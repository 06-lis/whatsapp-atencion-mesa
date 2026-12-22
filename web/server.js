const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');

const app = express();
const PORT = process.env.PORT || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev_secret_change_me';
const N8N_SEND_WEBHOOK_URL = process.env.N8N_SEND_WEBHOOK_URL || 'http://n8n:5678/webhook/enviar-whatsapp';

const pool = new Pool({
  host: process.env.POSTGRES_HOST || 'postgres',
  port: Number(process.env.POSTGRES_PORT || 5432),
  database: process.env.POSTGRES_DB || 'whatsapp_crm',
  user: process.env.POSTGRES_USER || 'crm_user',
  password: process.env.POSTGRES_PASSWORD || 'crm_password_mesa_2026',
});

app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// --- Utilidades de autenticación ligera (Cookie firmada HMAC-SHA256) ---
function hashPassword(password) {
  return crypto.createHash('sha256').update(String(password)).digest('hex');
}

function signToken(payloadObj) {
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (data.exp && Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const map = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      map[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return map;
}

function requireAuth(req, res, next) {
  const cookies = parseCookies(req);
  const session = verifyToken(cookies.session_token);
  if (!session) {
    return res.status(401).json({ ok: false, error: 'Sesión no válida o expirada' });
  }
  req.user = session;
  next();
}

// --- Healthcheck ---
app.get('/api/health', async (_req, res) => {
  try {
    const r = await pool.query('SELECT NOW() AS now');
    res.json({ ok: true, db: 'connected', now: r.rows[0].now });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// --- Autenticación ---
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ ok: false, error: 'Ingresa correo y contraseña' });
    }
    const result = await pool.query(
      'SELECT id, nombre, email, password_hash, rol, activo FROM usuarios WHERE LOWER(email) = LOWER($1)',
      [email.trim()]
    );
    const user = result.rows[0];
    if (!user || !user.activo || user.password_hash !== hashPassword(password)) {
      return res.status(401).json({ ok: false, error: 'Credenciales incorrectas' });
    }
    const token = signToken({
      id: user.id,
      nombre: user.nombre,
      email: user.email,
      rol: user.rol,
      exp: Date.now() + 1000 * 60 * 60 * 12, // 12 horas
    });
    res.setHeader('Set-Cookie', `session_token=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=43200`);
    res.json({ ok: true, user: { id: user.id, nombre: user.nombre, email: user.email, rol: user.rol } });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/auth/logout', (_req, res) => {
  res.setHeader('Set-Cookie', 'session_token=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res) => {
  const cookies = parseCookies(req);
  const session = verifyToken(cookies.session_token);
  if (!session) return res.status(401).json({ ok: false });
  res.json({ ok: true, user: session });
});

// --- Dashboard ---
app.get('/api/dashboard', requireAuth, async (_req, res) => {
  try {
    const [msgStats, convStats, techStats, recentHistory] = await Promise.all([
      pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE direccion = 'saliente')::int AS mensajes_enviados,
          COUNT(*) FILTER (WHERE direccion = 'entrante')::int AS mensajes_recibidos,
          COUNT(*)::int AS total_mensajes
        FROM mensajes
      `),
      pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE estado_atencion = 'Pendiente')::int AS consultas_pendientes,
          COUNT(*) FILTER (WHERE estado_atencion = 'En atención')::int AS consultas_en_atencion,
          COUNT(*) FILTER (WHERE estado_atencion = 'Atendido')::int AS consultas_atendidas,
          COUNT(*)::int AS total_conversaciones
        FROM conversaciones
      `),
      pool.query(`
        SELECT estado_mensaje, COUNT(*)::int AS total
        FROM mensajes
        GROUP BY estado_mensaje
      `),
      pool.query(`
        SELECT h.id, h.conversacion_id, h.estado_anterior, h.estado_nuevo, h.observacion, h.fecha_hora,
               COALESCE(u.nombre, 'Sistema / WhatsApp') AS usuario_nombre,
               ct.nombre AS contacto_nombre, ct.telefono AS contacto_telefono
        FROM historial_estados h
        LEFT JOIN usuarios u ON u.id = h.usuario_id
        JOIN conversaciones cv ON cv.id = h.conversacion_id
        JOIN contactos ct ON ct.id = cv.contacto_id
        ORDER BY h.fecha_hora DESC
        LIMIT 12
      `),
    ]);

    const estadosTecnicos = { Pendiente: 0, Enviado: 0, Entregado: 0, 'Leído': 0, Fallido: 0 };
    for (const row of techStats.rows) {
      estadosTecnicos[row.estado_mensaje] = row.total;
    }

    res.json({
      ok: true,
      resumen: {
        ...msgStats.rows[0],
        ...convStats.rows[0],
      },
      estados_tecnicos: estadosTecnicos,
      historial_reciente: recentHistory.rows,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// --- Contactos ---
app.get('/api/contactos', requireAuth, async (_req, res) => {
  try {
    const r = await pool.query('SELECT id, nombre, telefono, fecha_registro FROM contactos ORDER BY fecha_registro DESC');
    res.json({ ok: true, contactos: r.rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// --- Conversaciones ---
app.get('/api/conversaciones', requireAuth, async (req, res) => {
  try {
    const { estado, q } = req.query;
    const params = [];
    const where = [];

    if (estado && ['Pendiente', 'En atención', 'Atendido'].includes(estado)) {
      params.push(estado);
      where.push(`cv.estado_atencion = $${params.length}`);
    }
    if (q && q.trim()) {
      params.push(`%${q.trim()}%`);
      where.push(`(ct.nombre ILIKE $${params.length} OR ct.telefono ILIKE $${params.length})`);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const r = await pool.query(
      `
      SELECT
        cv.id,
        cv.contacto_id,
        cv.estado_atencion,
        cv.fecha_inicio,
        cv.fecha_cierre,
        cv.ultima_actividad,
        ct.nombre AS contacto_nombre,
        ct.telefono AS contacto_telefono,
        u.nombre AS agente_nombre,
        (SELECT COUNT(*)::int FROM mensajes m WHERE m.conversacion_id = cv.id) AS total_mensajes,
        (SELECT m.contenido FROM mensajes m WHERE m.conversacion_id = cv.id ORDER BY m.fecha_hora DESC, m.id DESC LIMIT 1) AS ultimo_mensaje,
        (SELECT m.direccion FROM mensajes m WHERE m.conversacion_id = cv.id ORDER BY m.fecha_hora DESC, m.id DESC LIMIT 1) AS ultima_direccion,
        (SELECT m.estado_mensaje FROM mensajes m WHERE m.conversacion_id = cv.id ORDER BY m.fecha_hora DESC, m.id DESC LIMIT 1) AS ultimo_estado_mensaje,
        (SELECT m.fecha_hora FROM mensajes m WHERE m.conversacion_id = cv.id ORDER BY m.fecha_hora DESC, m.id DESC LIMIT 1) AS ultima_fecha_mensaje
      FROM conversaciones cv
      JOIN contactos ct ON ct.id = cv.contacto_id
      LEFT JOIN usuarios u ON u.id = cv.agente_asignado_id
      ${whereSql}
      ORDER BY cv.ultima_actividad DESC, cv.id DESC
      `,
      params
    );

    res.json({ ok: true, conversaciones: r.rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// --- Detalle de conversación (mensajes + historial de estados) ---
app.get('/api/conversaciones/:id', requireAuth, async (req, res) => {
  try {
    const convId = Number(req.params.id);
    if (!Number.isInteger(convId)) return res.status(400).json({ ok: false, error: 'ID inválido' });

    const [convRes, msgRes, histRes] = await Promise.all([
      pool.query(
        `
        SELECT cv.*, ct.nombre AS contacto_nombre, ct.telefono AS contacto_telefono,
               u.nombre AS agente_nombre
        FROM conversaciones cv
        JOIN contactos ct ON ct.id = cv.contacto_id
        LEFT JOIN usuarios u ON u.id = cv.agente_asignado_id
        WHERE cv.id = $1
        `,
        [convId]
      ),
      pool.query(
        `
        SELECT m.*, u.nombre AS usuario_nombre
        FROM mensajes m
        LEFT JOIN usuarios u ON u.id = m.usuario_id
        WHERE m.conversacion_id = $1
        ORDER BY m.fecha_hora ASC, m.id ASC
        `,
        [convId]
      ),
      pool.query(
        `
        SELECT h.*, COALESCE(u.nombre, 'Sistema / WhatsApp') AS usuario_nombre
        FROM historial_estados h
        LEFT JOIN usuarios u ON u.id = h.usuario_id
        WHERE h.conversacion_id = $1
        ORDER BY h.fecha_hora DESC, h.id DESC
        `,
        [convId]
      ),
    ]);

    if (!convRes.rows.length) {
      return res.status(404).json({ ok: false, error: 'Conversación no encontrada' });
    }

    res.json({
      ok: true,
      conversacion: convRes.rows[0],
      mensajes: msgRes.rows,
      historial_estados: histRes.rows,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// --- Cambiar estado de atención de una conversación ---
app.patch('/api/conversaciones/:id/estado', requireAuth, async (req, res) => {
  const client = await pool.connect();
  try {
    const convId = Number(req.params.id);
    const { estado_nuevo, observacion } = req.body || {};

    if (!['Pendiente', 'En atención', 'Atendido'].includes(estado_nuevo)) {
      return res.status(400).json({ ok: false, error: 'Estado de atención no válido' });
    }

    await client.query('BEGIN');
    const current = await client.query('SELECT id, estado_atencion FROM conversaciones WHERE id = $1 FOR UPDATE', [convId]);
    if (!current.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ ok: false, error: 'Conversación no encontrada' });
    }

    const estadoAnterior = current.rows[0].estado_atencion;
    if (estadoAnterior === estado_nuevo) {
      await client.query('ROLLBACK');
      return res.json({ ok: true, message: 'La conversación ya se encuentra en ese estado' });
    }

    const fechaCierreSql = estado_nuevo === 'Atendido' ? 'NOW()' : 'NULL';
    await client.query(
      `
      UPDATE conversaciones
      SET estado_atencion = $1,
          agente_asignado_id = $2,
          fecha_cierre = ${fechaCierreSql},
          ultima_actividad = NOW()
      WHERE id = $3
      `,
      [estado_nuevo, req.user.id, convId]
    );

    await client.query(
      `
      INSERT INTO historial_estados (conversacion_id, estado_anterior, estado_nuevo, usuario_id, observacion, fecha_hora)
      VALUES ($1, $2, $3, $4, $5, NOW())
      `,
      [convId, estadoAnterior, estado_nuevo, req.user.id, observacion || null]
    );

    await client.query('COMMIT');
    res.json({ ok: true, estado_anterior: estadoAnterior, estado_nuevo });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ ok: false, error: err.message });
  } finally {
    client.release();
  }
});

// --- Enviar mensaje mediante n8n -> WhatsApp Cloud API ---
app.post('/api/mensajes/enviar', requireAuth, async (req, res) => {
  try {
    const { conversacion_id, destinatario, contenido, nombre_contacto } = req.body || {};
    const texto = String(contenido || '').trim();
    let telefonoDestino = String(destinatario || '').replace(/[^0-9]/g, '');

    if (!texto) {
      return res.status(400).json({ ok: false, error: 'El contenido del mensaje es obligatorio' });
    }

    if (conversacion_id && !telefonoDestino) {
      const r = await pool.query(
        'SELECT ct.telefono FROM conversaciones cv JOIN contactos ct ON ct.id = cv.contacto_id WHERE cv.id = $1',
        [Number(conversacion_id)]
      );
      if (r.rows.length) telefonoDestino = r.rows[0].telefono;
    }

    if (!telefonoDestino || telefonoDestino.length < 8) {
      return res.status(400).json({ ok: false, error: 'Número de destino inválido (incluye código de país, ej. 5917XXXXXXX)' });
    }

    const payload = {
      conversacion_id: conversacion_id ? Number(conversacion_id) : null,
      destinatario: telefonoDestino,
      contenido: texto,
      nombre_contacto: nombre_contacto || null,
      usuario_id: req.user.id,
    };

    const n8nResp = await fetch(N8N_SEND_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const textResp = await n8nResp.text();
    let data;
    try {
      data = JSON.parse(textResp);
    } catch {
      data = { ok: false, error: textResp || `Respuesta inesperada de n8n (HTTP ${n8nResp.status})` };
    }

    if (!n8nResp.ok || !data.ok) {
      return res.status(n8nResp.ok ? 502 : n8nResp.status).json({
        ok: false,
        estado_mensaje: data.estado_mensaje || 'Fallido',
        mensaje_id: data.mensaje_id || null,
        conversacion_id: data.conversacion_id || conversacion_id || null,
        error: data.error || data.message || 'No se pudo enviar el mensaje vía n8n / Meta Cloud API',
      });
    }

    res.json({ ok: true, ...data });
  } catch (err) {
    res.status(502).json({
      ok: false,
      estado_mensaje: 'Fallido',
      error: `Error conectando con el workflow de n8n: ${err.message}`,
    });
  }
});

// --- Historial de envíos salientes (para el Módulo de Envío) ---
app.get('/api/mensajes/salientes', requireAuth, async (_req, res) => {
  try {
    const r = await pool.query(`
      SELECT m.id, m.conversacion_id, m.remitente, m.destinatario, m.contenido,
             m.estado_mensaje, m.whatsapp_message_id, m.error_detalle, m.fecha_hora,
             ct.nombre AS contacto_nombre, u.nombre AS usuario_nombre
      FROM mensajes m
      JOIN conversaciones cv ON cv.id = m.conversacion_id
      JOIN contactos ct ON ct.id = cv.contacto_id
      LEFT JOIN usuarios u ON u.id = m.usuario_id
      WHERE m.direccion = 'saliente'
      ORDER BY m.fecha_hora DESC, m.id DESC
      LIMIT 30
    `);
    res.json({ ok: true, mensajes: r.rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Servidor Web WhatsApp CRM escuchando en http://0.0.0.0:${PORT}`);
});

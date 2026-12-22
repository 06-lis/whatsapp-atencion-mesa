const state = {
  user: null,
  activeView: 'dashboard',
  selectedConvId: null,
  chatFilter: '',
  chatSearch: '',
  atencionFilter: '',
  pollTimer: null,
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleString('es-BO', { dateStyle: 'short', timeStyle: 'short' });
}

function fmtTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('es-BO', { hour: '2-digit', minute: '2-digit' });
}

function badgeAtencion(estado) {
  const cls =
    estado === 'Atendido' ? 'badge-atendido' :
    estado === 'En atención' ? 'badge-en-atencion' : 'badge-pendiente';
  return `<span class="badge ${cls}">${escapeHtml(estado)}</span>`;
}

function badgeMensaje(estado) {
  const map = {
    Pendiente: 'badge-pendiente',
    Enviado: 'badge-enviado',
    Entregado: 'badge-entregado',
    'Leído': 'badge-leido',
    Fallido: 'badge-fallido',
  };
  return `<span class="badge ${map[estado] || 'badge-enviado'}">${escapeHtml(estado)}</span>`;
}

function renderTicks(m) {
  if (m.direccion === 'entrante') return '';
  if (m.estado_mensaje === 'Pendiente') return `<span title="Pendiente">Pendiente</span>`;
  if (m.estado_mensaje === 'Enviado') return `<span title="Enviado">✓</span>`;
  if (m.estado_mensaje === 'Entregado') return `<span title="Entregado">✓✓</span>`;
  if (m.estado_mensaje === 'Leído') return `<span class="tick-read" title="Leído">✓✓</span>`;
  if (m.estado_mensaje === 'Fallido') {
    return `<span class="tick-fail" title="${escapeHtml(m.error_detalle || 'Error de envío')}">✕ Fallido</span>`;
  }
  return '';
}

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add('hidden'), 3200);
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  const data = await res.json().catch(() => ({ ok: false, error: 'Respuesta inválida' }));
  if (res.status === 401 && !url.includes('/api/auth/')) {
    showLogin();
  }
  return { ok: res.ok && data.ok, status: res.status, data };
}

// --- AUTH ---
function showLogin() {
  clearInterval(state.pollTimer);
  $('app-screen').classList.add('hidden');
  $('login-screen').classList.remove('hidden');
}

function showApp(user) {
  state.user = user;
  $('user-name').textContent = user.nombre;
  $('user-role').textContent = user.rol;
  $('login-screen').classList.add('hidden');
  $('app-screen').classList.remove('hidden');
  refreshCurrentView();
  clearInterval(state.pollTimer);
  state.pollTimer = setInterval(refreshCurrentView, 4000);
}

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('login-error').classList.add('hidden');
  const { ok, data } = await api('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      email: $('login-email').value,
      password: $('login-password').value,
    }),
  });
  if (!ok) {
    $('login-error').textContent = data.error || 'Error al iniciar sesión';
    $('login-error').classList.remove('hidden');
    return;
  }
  showApp(data.user);
});

$('btn-logout').addEventListener('click', async () => {
  await api('/api/auth/logout', { method: 'POST' });
  showLogin();
});

// --- NAVEGACIÓN ---
function switchView(view) {
  state.activeView = view;
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  document.querySelectorAll('.view').forEach((s) => s.classList.toggle('active', s.id === `view-${view}`));
  refreshCurrentView();
}

document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});

async function refreshCurrentView() {
  if (!state.user) return;
  await loadDashboard(state.activeView === 'dashboard');
  if (state.activeView === 'conversaciones') {
    await loadConversationsList();
    if (state.selectedConvId) await loadConversationDetail(state.selectedConvId, true);
  } else if (state.activeView === 'enviar') {
    await loadSendModule();
  } else if (state.activeView === 'atencion') {
    await loadAtencionTable();
  }
}

// --- DASHBOARD ---
async function loadDashboard(renderFull = true) {
  const { ok, data } = await api('/api/dashboard');
  if (!ok) return;

  const r = data.resumen;
  const badge = $('nav-badge-pendientes');
  if (r.consultas_pendientes > 0) {
    badge.textContent = r.consultas_pendientes;
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }

  if (!renderFull) return;

  $('kpi-enviados').textContent = r.mensajes_enviados;
  $('kpi-recibidos').textContent = r.mensajes_recibidos;
  $('kpi-pendientes').textContent = r.consultas_pendientes;
  $('kpi-en-atencion').textContent = r.consultas_en_atencion;
  $('kpi-atendidas').textContent = r.consultas_atendidas;

  for (const k of ['Pendiente', 'Enviado', 'Entregado', 'Leído', 'Fallido']) {
    const el = $(`tech-${k}`);
    if (el) el.textContent = data.estados_tecnicos[k] || 0;
  }

  const tbody = $('dashboard-history-body');
  if (!data.historial_reciente.length) {
    tbody.innerHTML = '<tr><td colspan="4" class="empty-cell">Sin movimientos registrados aún</td></tr>';
  } else {
    tbody.innerHTML = data.historial_reciente
      .map(
        (h) => `
        <tr>
          <td>${fmtDateTime(h.fecha_hora)}</td>
          <td><strong>${escapeHtml(h.contacto_nombre)}</strong><br/><small>${escapeHtml(h.contacto_telefono)}</small></td>
          <td>${h.estado_anterior ? badgeAtencion(h.estado_anterior) + ' → ' : ''}${badgeAtencion(h.estado_nuevo)}</td>
          <td>${escapeHtml(h.usuario_nombre)}</td>
        </tr>`
      )
      .join('');
  }
}

$('btn-refresh-dashboard').addEventListener('click', () => loadDashboard(true));

// --- CONVERSACIONES ---
async function loadConversationsList() {
  const qs = new URLSearchParams();
  if (state.chatFilter) qs.set('estado', state.chatFilter);
  if (state.chatSearch) qs.set('q', state.chatSearch);

  const { ok, data } = await api(`/api/conversaciones?${qs.toString()}`);
  if (!ok) return;

  const list = $('chat-list');
  if (!data.conversaciones.length) {
    list.innerHTML = '<div class="empty-cell">No hay conversaciones con ese filtro</div>';
    return;
  }

  list.innerHTML = data.conversaciones
    .map(
      (c) => `
      <div class="chat-item ${c.id === state.selectedConvId ? 'selected' : ''}" data-conv-id="${c.id}">
        <div class="chat-item-top">
          <span class="chat-item-name">${escapeHtml(c.contacto_nombre)}</span>
          <span class="chat-item-time">${fmtTime(c.ultima_fecha_mensaje || c.ultima_actividad)}</span>
        </div>
        <div class="chat-item-preview">${escapeHtml(c.ultimo_mensaje || 'Sin mensajes')}</div>
        <div class="chat-item-top">
          <small style="color:#64748b">${escapeHtml(c.contacto_telefono)}</small>
          ${badgeAtencion(c.estado_atencion)}
        </div>
      </div>`
    )
    .join('');

  list.querySelectorAll('.chat-item').forEach((el) => {
    el.addEventListener('click', () => {
      state.selectedConvId = Number(el.dataset.convId);
      loadConversationsList();
      loadConversationDetail(state.selectedConvId, false);
    });
  });
}

async function loadConversationDetail(convId, silent = false) {
  const { ok, data } = await api(`/api/conversaciones/${convId}`);
  if (!ok) return;

  const cv = data.conversacion;
  $('chat-empty').classList.add('hidden');
  $('chat-active').classList.remove('hidden');

  $('chat-contact-name').textContent = cv.contacto_nombre;
  $('chat-contact-meta').textContent = `Tel: +${cv.contacto_telefono} • Conversación #${cv.id}${cv.agente_nombre ? ' • Agente: ' + cv.agente_nombre : ''}`;

  const badge = $('chat-current-badge');
  badge.className = 'badge ' + (
    cv.estado_atencion === 'Atendido' ? 'badge-atendido' :
    cv.estado_atencion === 'En atención' ? 'badge-en-atencion' : 'badge-pendiente'
  );
  badge.textContent = cv.estado_atencion;

  const msgBox = $('chat-messages');
  const wasAtBottom = msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight < 60;

  msgBox.innerHTML = data.mensajes
    .map(
      (m) => `
      <div class="msg-bubble ${m.direccion === 'saliente' ? 'msg-out' : 'msg-in'}">
        <div>${escapeHtml(m.contenido)}</div>
        <div class="msg-meta">
          <span>${fmtTime(m.fecha_hora)}</span>
          ${renderTicks(m)}
        </div>
      </div>`
    )
    .join('');

  if (!silent || wasAtBottom) {
    msgBox.scrollTop = msgBox.scrollHeight;
  }

  $('chat-history-list').innerHTML = data.historial_estados.length
    ? data.historial_estados
        .map(
          (h) => `
          <div class="history-item">
            <div>${h.estado_anterior ? escapeHtml(h.estado_anterior) + ' → ' : ''}<strong>${escapeHtml(h.estado_nuevo)}</strong></div>
            <div style="color:#64748b;margin-top:2px">${escapeHtml(h.usuario_nombre)} • ${fmtDateTime(h.fecha_hora)}</div>
            ${h.observacion ? `<div style="margin-top:3px">${escapeHtml(h.observacion)}</div>` : ''}
          </div>`
        )
        .join('')
    : '<div class="empty-cell">Sin historial</div>';
}

document.querySelectorAll('#view-conversaciones .filter-pills .pill').forEach((p) => {
  p.addEventListener('click', () => {
    document.querySelectorAll('#view-conversaciones .filter-pills .pill').forEach((x) => x.classList.remove('active'));
    p.classList.add('active');
    state.chatFilter = p.dataset.estado;
    loadConversationsList();
  });
});

$('chat-search').addEventListener('input', (e) => {
  state.chatSearch = e.target.value;
  loadConversationsList();
});

$('btn-toggle-history').addEventListener('click', () => {
  $('chat-history-drawer').classList.toggle('hidden');
});

document.querySelectorAll('[data-set-state]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    if (!state.selectedConvId) return;
    const nuevo = btn.dataset.setState;
    const { ok, data } = await api(`/api/conversaciones/${state.selectedConvId}/estado`, {
      method: 'PATCH',
      body: JSON.stringify({ estado_nuevo: nuevo }),
    });
    if (ok) {
      showToast(`Estado actualizado a "${nuevo}"`);
      await loadConversationDetail(state.selectedConvId, true);
      await loadConversationsList();
      await loadDashboard(false);
    } else {
      showToast(data.error || 'Error cambiando estado');
    }
  });
});

$('chat-reply-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.selectedConvId) return;
  const input = $('chat-reply-input');
  const texto = input.value.trim();
  if (!texto) return;

  const btn = $('chat-reply-btn');
  const fb = $('chat-reply-feedback');
  btn.disabled = true;
  fb.classList.add('hidden');

  const { ok, data } = await api('/api/mensajes/enviar', {
    method: 'POST',
    body: JSON.stringify({ conversacion_id: state.selectedConvId, contenido: texto }),
  });

  btn.disabled = false;
  if (ok) {
    input.value = '';
    showToast('Mensaje enviado vía WhatsApp Cloud API');
  } else {
    fb.textContent = `Error de envío (registrado como Fallido): ${data.error}`;
    fb.classList.remove('hidden');
  }
  await loadConversationDetail(state.selectedConvId, false);
  await loadConversationsList();
});

// --- MÓDULO DE ENVÍO ---
async function loadSendModule() {
  const [cRes, mRes] = await Promise.all([api('/api/contactos'), api('/api/mensajes/salientes')]);
  if (cRes.ok) {
    const sel = $('send-contact-select');
    const prev = sel.value;
    sel.innerHTML =
      '<option value="">-- Ingresar número manualmente --</option>' +
      cRes.data.contactos
        .map((c) => `<option value="${escapeHtml(c.telefono)}" data-name="${escapeHtml(c.nombre)}">${escapeHtml(c.nombre)} (+${escapeHtml(c.telefono)})</option>`)
        .join('');
    sel.value = prev;
  }
  if (mRes.ok) {
    const tbody = $('sent-log-body');
    tbody.innerHTML = mRes.data.mensajes.length
      ? mRes.data.mensajes
          .map(
            (m) => `
            <tr>
              <td>${fmtDateTime(m.fecha_hora)}</td>
              <td><strong>${escapeHtml(m.contacto_nombre)}</strong><br/><small>+${escapeHtml(m.destinatario)}</small></td>
              <td>${escapeHtml(m.contenido)}</td>
              <td>${badgeMensaje(m.estado_mensaje)}${m.error_detalle ? `<br/><small style="color:#b91c1c">${escapeHtml(m.error_detalle)}</small>` : ''}</td>
            </tr>`
          )
          .join('')
      : '<tr><td colspan="4" class="empty-cell">Sin envíos registrados aún</td></tr>';
  }
}

$('send-contact-select').addEventListener('change', (e) => {
  const opt = e.target.selectedOptions[0];
  if (opt && opt.value) {
    $('send-phone').value = opt.value;
    $('send-name').value = opt.dataset.name || '';
  }
});

$('send-message-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('send-submit-btn');
  const box = $('send-result-box');
  btn.disabled = true;
  box.classList.add('hidden');

  const { ok, data } = await api('/api/mensajes/enviar', {
    method: 'POST',
    body: JSON.stringify({
      destinatario: $('send-phone').value,
      nombre_contacto: $('send-name').value,
      contenido: $('send-content').value,
    }),
  });

  btn.disabled = false;
  box.classList.remove('hidden', 'result-ok', 'result-err');
  if (ok) {
    box.classList.add('result-ok');
    box.innerHTML = `<strong>✓ Mensaje Enviado</strong><br/>Estado: ${escapeHtml(data.estado_mensaje)} • ID WhatsApp: <code>${escapeHtml(data.whatsapp_message_id || 'N/A')}</code>`;
    $('send-content').value = '';
  } else {
    box.classList.add('result-err');
    box.innerHTML = `<strong>✕ Error al enviar (Estado: Fallido)</strong><br/>${escapeHtml(data.error)}`;
  }
  await loadSendModule();
});

// --- MÓDULO DE ATENCIÓN AL CLIENTE ---
async function loadAtencionTable() {
  const qs = state.atencionFilter ? `?estado=${encodeURIComponent(state.atencionFilter)}` : '';
  const { ok, data } = await api(`/api/conversaciones${qs}`);
  if (!ok) return;

  const tbody = $('atencion-table-body');
  if (!data.conversaciones.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">No hay consultas en este estado</td></tr>';
    return;
  }

  tbody.innerHTML = data.conversaciones
    .map(
      (c) => `
      <tr>
        <td>#${c.id}</td>
        <td><strong>${escapeHtml(c.contacto_nombre)}</strong><br/><small>+${escapeHtml(c.contacto_telefono)}</small></td>
        <td>${badgeAtencion(c.estado_atencion)}</td>
        <td>${escapeHtml(c.agente_nombre || 'Sin asignar')}</td>
        <td><small>Inicio: ${fmtDateTime(c.fecha_inicio)}<br/>Cierre: ${fmtDateTime(c.fecha_cierre)}</small></td>
        <td>${c.total_mensajes}</td>
        <td>
          <div style="display:flex;gap:4px;flex-wrap:wrap">
            <button class="btn-secondary btn-sm" data-open-conv="${c.id}">Abrir chat</button>
            ${c.estado_atencion !== 'En atención' ? `<button class="btn-state btn-state-blue" data-quick-state="${c.id}" data-nuevo="En atención">En atención</button>` : ''}
            ${c.estado_atencion !== 'Atendido' ? `<button class="btn-state btn-state-green" data-quick-state="${c.id}" data-nuevo="Atendido">Atendido</button>` : ''}
          </div>
        </td>
      </tr>`
    )
    .join('');

  tbody.querySelectorAll('[data-open-conv]').forEach((b) => {
    b.addEventListener('click', () => {
      state.selectedConvId = Number(b.dataset.openConv);
      switchView('conversaciones');
    });
  });

  tbody.querySelectorAll('[data-quick-state]').forEach((b) => {
    b.addEventListener('click', async () => {
      const id = Number(b.dataset.quickState);
      const nuevo = b.dataset.nuevo;
      const { ok: resOk } = await api(`/api/conversaciones/${id}/estado`, {
        method: 'PATCH',
        body: JSON.stringify({ estado_nuevo: nuevo }),
      });
      if (resOk) {
        showToast(`Consulta #${id} marcada como "${nuevo}"`);
        loadAtencionTable();
        loadDashboard(false);
      }
    });
  });
}

document.querySelectorAll('#atencion-filters .pill').forEach((p) => {
  p.addEventListener('click', () => {
    document.querySelectorAll('#atencion-filters .pill').forEach((x) => x.classList.remove('active'));
    p.classList.add('active');
    state.atencionFilter = p.dataset.atEstado;
    loadAtencionTable();
  });
});

// --- INIT ---
(async function init() {
  const { ok, data } = await api('/api/auth/me');
  if (ok && data.user) showApp(data.user);
  else showLogin();
})();

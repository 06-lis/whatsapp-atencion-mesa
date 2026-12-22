-- ============================================================================
-- SISTEMA WEB DE GESTIÓN DE MENSAJES Y ATENCIÓN AL CLIENTE (WHATSAPP CLOUD API)
-- Motor: PostgreSQL 16
-- Examen de Mesa - Ingeniería de Software II
-- ============================================================================

-- 1. Tabla de Usuarios (Agentes de atención y administradores)
CREATE TABLE IF NOT EXISTS usuarios (
    id SERIAL PRIMARY KEY,
    nombre VARCHAR(120) NOT NULL,
    email VARCHAR(150) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    rol VARCHAR(30) NOT NULL DEFAULT 'agente' CHECK (rol IN ('admin', 'agente')),
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    fecha_creacion TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Tabla de Contactos (Clientes de WhatsApp)
CREATE TABLE IF NOT EXISTS contactos (
    id SERIAL PRIMARY KEY,
    nombre VARCHAR(150) NOT NULL,
    telefono VARCHAR(30) NOT NULL UNIQUE,
    fecha_registro TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Tabla de Conversaciones (Control de estados administrativos de atención)
CREATE TABLE IF NOT EXISTS conversaciones (
    id SERIAL PRIMARY KEY,
    contacto_id INTEGER NOT NULL REFERENCES contactos(id) ON DELETE CASCADE,
    estado_atencion VARCHAR(20) NOT NULL DEFAULT 'Pendiente'
        CHECK (estado_atencion IN ('Pendiente', 'En atención', 'Atendido')),
    agente_asignado_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    fecha_inicio TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    fecha_cierre TIMESTAMPTZ NULL,
    ultima_actividad TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Tabla de Mensajes (Control de estados técnicos de WhatsApp)
CREATE TABLE IF NOT EXISTS mensajes (
    id SERIAL PRIMARY KEY,
    conversacion_id INTEGER NOT NULL REFERENCES conversaciones(id) ON DELETE CASCADE,
    remitente VARCHAR(30) NOT NULL,
    destinatario VARCHAR(30) NOT NULL,
    contenido TEXT NOT NULL,
    direccion VARCHAR(15) NOT NULL CHECK (direccion IN ('entrante', 'saliente')),
    estado_mensaje VARCHAR(20) NOT NULL DEFAULT 'Pendiente'
        CHECK (estado_mensaje IN ('Pendiente', 'Enviado', 'Entregado', 'Leído', 'Fallido')),
    whatsapp_message_id VARCHAR(150) UNIQUE,
    error_detalle TEXT NULL,
    usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    fecha_hora TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Tabla de Historial de Estados de Atención (Auditoría de cambios)
CREATE TABLE IF NOT EXISTS historial_estados (
    id SERIAL PRIMARY KEY,
    conversacion_id INTEGER NOT NULL REFERENCES conversaciones(id) ON DELETE CASCADE,
    estado_anterior VARCHAR(20) NULL
        CHECK (estado_anterior IS NULL OR estado_anterior IN ('Pendiente', 'En atención', 'Atendido')),
    estado_nuevo VARCHAR(20) NOT NULL
        CHECK (estado_nuevo IN ('Pendiente', 'En atención', 'Atendido')),
    usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    observacion TEXT NULL,
    fecha_hora TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Índices para consultas rápidas desde la App Web y n8n
CREATE INDEX IF NOT EXISTS idx_contactos_telefono ON contactos(telefono);
CREATE INDEX IF NOT EXISTS idx_conversaciones_contacto ON conversaciones(contacto_id);
CREATE INDEX IF NOT EXISTS idx_conversaciones_estado ON conversaciones(estado_atencion);
CREATE INDEX IF NOT EXISTS idx_mensajes_conversacion ON mensajes(conversacion_id);
CREATE INDEX IF NOT EXISTS idx_mensajes_wamid ON mensajes(whatsapp_message_id);
CREATE INDEX IF NOT EXISTS idx_mensajes_direccion ON mensajes(direccion);
CREATE INDEX IF NOT EXISTS idx_historial_conversacion ON historial_estados(conversacion_id);

-- ============================================================================
-- DATOS INICIALES (Usuarios de prueba para la aplicación web)
-- Contraseña por defecto para ambos usuarios: admin123
-- (Hash SHA-256 con salt fijo manejado por la app o bcrypt)
-- ============================================================================
INSERT INTO usuarios (nombre, email, password_hash, rol)
VALUES
    ('Administrador Sistema', 'admin@sistema.local', '240be518fabd2724ddb6f04eeb1da5967448d7e831c08c8fa822809f74c720a9', 'admin'),
    ('Agente de Atención 1', 'agente@sistema.local', '240be518fabd2724ddb6f04eeb1da5967448d7e831c08c8fa822809f74c720a9', 'agente')
ON CONFLICT (email) DO NOTHING;

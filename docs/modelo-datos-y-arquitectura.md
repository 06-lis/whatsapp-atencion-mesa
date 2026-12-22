# Análisis, Diseño, Arquitectura y Modelo de Datos

**Proyecto:** Sistema Web de Gestión de Mensajes y Atención al Cliente mediante WhatsApp  
**Materia:** Ingeniería de Software II — Examen de Mesa  

---

## 1. Análisis del Problema y Solución

El sistema permite centralizar la atención al cliente por WhatsApp utilizando la **API oficial WhatsApp Business Cloud API de Meta**, orquestada mediante **n8n** y persistida en **PostgreSQL**, todo desplegado localmente mediante **Docker Compose**.

### Separación de Estados (Requerimiento Clave)
1. **Estados técnicos del mensaje (`mensajes.estado_mensaje`)**: Reflejan el ciclo de vida del envío/entrega reportado por Meta:
   - `Pendiente` → Registrado antes de confirmación de WhatsApp.
   - `Enviado` → Confirmado como `sent` por WhatsApp Cloud API.
   - `Entregado` → Confirmado como `delivered` vía webhook de estado.
   - `Leído` → Confirmado como `read` vía webhook de estado.
   - `Fallido` → Error de comunicación o rechazo por parte de Meta (`failed`).
2. **Estados administrativos de atención (`conversaciones.estado_atencion`)**: Reflejan el flujo de trabajo del agente de soporte:
   - `Pendiente` → Consulta nueva aún no atendida.
   - `En atención` → Un agente tomó la consulta y está respondiendo.
   - `Atendido` → Consulta resuelta y cerrada (se registra `fecha_cierre`).

Cada cambio en el estado administrativo queda auditado en `historial_estados` indicando `estado_anterior`, `estado_nuevo`, `usuario_id` y `fecha_hora`.

---

## 2. Arquitectura del Sistema

```mermaid
flowchart LR
    Cliente["Cliente WhatsApp (+591)"]
    Meta["Meta WhatsApp Business Cloud API"]
    Tunnel["Cloudflare Tunnel (HTTPS Público)"]
    N8N["n8n (Automatización / Workflows)"]
    DB[("PostgreSQL 16 (Persistencia)")]
    Web["Aplicación Web (Node.js + Express + UI)"]
    Agente["Agente de Atención (Navegador)"]

    Cliente <-->|"Mensajes WhatsApp"| Meta
    Meta -->|"Webhook HTTPS (Mensajes y Estados)"| Tunnel
    Tunnel -->|"HTTP interno :5678"| N8N
    N8N -->|"Guarda mensajes / Actualiza estados"| DB
    Agente <-->|"HTTP :3000 (Conversaciones, Envío, Dashboard)"| Web
    Web <-->|"Consultas SQL / Estados de Atención"| DB
    Web -->|"POST Webhook interno (Enviar mensaje)"| N8N
    N8N -->|"POST Graph API (Enviar mensaje)"| Meta
```

---

## 3. Modelo Entidad-Relación (ER)

```mermaid
erDiagram
    USUARIOS ||--o{ CONVERSACIONES : "atiende"
    USUARIOS ||--o{ MENSAJES : "envia"
    USUARIOS ||--o{ HISTORIAL_ESTADOS : "registra_cambio"
    CONTACTOS ||--o{ CONVERSACIONES : "inicia"
    CONVERSACIONES ||--o{ MENSAJES : "contiene"
    CONVERSACIONES ||--o{ HISTORIAL_ESTADOS : "audita"

    USUARIOS {
        int id PK
        varchar nombre
        varchar email UK
        varchar password_hash
        varchar rol
        boolean activo
        timestamptz fecha_creacion
    }

    CONTACTOS {
        int id PK
        varchar nombre
        varchar telefono UK
        timestamptz fecha_registro
    }

    CONVERSACIONES {
        int id PK
        int contacto_id FK
        varchar estado_atencion
        int agente_asignado_id FK
        timestamptz fecha_inicio
        timestamptz fecha_cierre
        timestamptz ultima_actividad
    }

    MENSAJES {
        int id PK
        int conversacion_id FK
        varchar remitente
        varchar destinatario
        text contenido
        varchar direccion
        varchar estado_mensaje
        varchar whatsapp_message_id UK
        text error_detalle
        int usuario_id FK
        timestamptz fecha_hora
    }

    HISTORIAL_ESTADOS {
        int id PK
        int conversacion_id FK
        varchar estado_anterior
        varchar estado_nuevo
        int usuario_id FK
        text observacion
        timestamptz fecha_hora
    }
```

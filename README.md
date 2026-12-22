# Sistema Web de Gestión de Mensajes y Atención al Cliente mediante WhatsApp

**Materia:** Ingeniería de Software II — Examen de Mesa  
**Videotutorial en YouTube (Público):** *(Pegar aquí el enlace público de YouTube antes de entregar)*

---

## 1. Descripción del Sistema
Aplicación web desplegada localmente en contenedores Docker para enviar, recibir, almacenar, consultar y gestionar mensajes de WhatsApp utilizando la **API oficial WhatsApp Business Cloud API de Meta** y automatización de procesos con **n8n**.

Diferencia estrictamente:
- **Estados técnicos del mensaje:** `Pendiente`, `Enviado`, `Entregado`, `Leído`, `Fallido`.
- **Estados administrativos de atención:** `Pendiente`, `En atención`, `Atendido` (con auditoría de cambios por usuario en `historial_estados`).

---

## 2. Arquitectura del Sistema

![Diagrama de Arquitectura](docs/diagrama-arquitectura.svg)

---

## 3. Modelo Entidad-Relación (PostgreSQL 16)

![Diagrama Entidad-Relación](docs/diagrama-entidad-relacion.svg)

Ver el detalle completo de análisis, arquitectura y diagrama Mermaid en [docs/modelo-datos-y-arquitectura.md](docs/modelo-datos-y-arquitectura.md).

---

## 4. Estructura de Entregables

```text
Proyecto-Mesa/
├── docker-compose.yml                  # Orquestación de PostgreSQL, n8n, Cloudflared y Web
├── Dockerfile                          # Imagen Docker de la aplicación web (Node.js 20)
├── .env.example                        # Variables de entorno sin credenciales reales
├── .gitignore                          # Excluye .env y archivos temporales
├── database/
│   └── init.sql                        # Esquema PostgreSQL (5 tablas, índices y usuarios demo)
├── docs/
│   ├── diagrama-arquitectura.svg       # Diagrama visual de arquitectura
│   ├── diagrama-entidad-relacion.svg   # Diagrama visual Entidad-Relación
│   └── modelo-datos-y-arquitectura.md  # Análisis, diseño y diagramas en Mermaid
├── n8n/
│   └── workflows/
│       ├── 01-whatsapp-webhook-recepcion.json
│       └── 02-whatsapp-enviar-mensaje.json
└── web/
    ├── package.json
    ├── server.js                       # API REST Express + Autenticación + PostgreSQL + n8n
    └── public/                         # Interfaz Web (Dashboard, Conversaciones, Envío, Atención)
        ├── index.html
        ├── styles.css
        └── app.js
```

---

## 5. Instalación y Ejecución Local

1. Copiar `.env.example` a `.env` y completar tus credenciales de Meta (`WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_PHONE`, `WHATSAPP_ACCESS_TOKEN`).
2. Levantar todos los contenedores:
   ```bash
   docker compose up -d --build
   ```
3. Consultar la URL HTTPS pública del túnel para registrar el Webhook en Meta:
   ```bash
   docker logs mesa_tunnel 2>&1 | Select-String "trycloudflare.com"
   ```
4. Configurar **n8n** en `http://localhost:5678`:
   - Crear credencial PostgreSQL (`host: postgres`, `db: whatsapp_crm`, `port: 5432`).
   - Importar y publicar los 2 archivos JSON ubicados en `n8n/workflows/`.
5. Configurar el Webhook en **Meta for Developers** hacia `https://<tu-tunel>.trycloudflare.com/webhook/whatsapp-meta` usando el `WHATSAPP_VERIFY_TOKEN` definido en `.env` y suscribirse al campo `messages`.
6. Abrir la aplicación web en `http://localhost:3000`:
   - **Agente:** `agente@sistema.local` / `admin123`
   - **Admin:** `admin@sistema.local` / `admin123`

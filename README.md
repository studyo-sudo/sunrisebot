# SunriseBOT

Proyecto base para SunriseBOT con landing, panel beta y backend local.

## Como arrancarlo

1. Haz doble clic en `run.bat`.
2. Se abrira un servidor local en `https://localhost:4173`.
3. El navegador se abrira solo en la landing.
4. Tambien puedes entrar manualmente a `https://localhost:4173/panel.html` para el panel beta.

## Lo que ya queda listo

- Landing simple, estetica y formal.
- Boton de contacto con tu Discord `tangov91`.
- Panel con comandos editables.
- Base de datos local por canal.
- Simulador de respuestas.
- Sugerencias de comando con IA local.
- Integracion preparada para OpenAI cuando agregues la clave real.

## Lo que faltara para produccion

- `TWITCH_CLIENT_ID`
- `TWITCH_CLIENT_SECRET`
- `TWITCH_REDIRECT_URI`
- `OPENAI_API_KEY`
- Hosting final para desplegar la web y el bot 24/7

## Archivo de configuracion

Si quieres activar integraciones reales, copia `.env.example` a `.env` y completa los valores.
Si Twitch no te deja guardar un redirect `http://localhost`, usa una URL `https` real para el MVP temporalmente. SunriseBOT ya crea un certificado local para `https://localhost` al arrancar.
La URL que tiene que coincidir exactamente en Twitch es `https://localhost:4173/auth/twitch/callback`.

## Notas

- El boton `Copiar usuario` usa `tangov91`.
- El panel ya muestra datos demo para que veas la experiencia completa sin configurar nada.

## Ideas futuras

- Marketplace de assets: permitir que artistas publiquen overlays, notificaciones, musica sin copyright y recursos para streamers. Modelo posible: suscripcion paga para publicar assets ilimitados y plan gratuito limitado a 2-3 assets por mes.

## Estructura

- `index.html`: contenido de la landing.
- `styles.css`: diseno visual.
- `main.js`: animaciones suaves.

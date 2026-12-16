# 🦆 Duck IA

App Android para chatear con una IA **local** (Ollama). Incluye:

- **Sitio de descarga** (`docs/`) con el botón para bajar el APK y las instrucciones.
- **App de chat** (`docs/app/`): la misma interfaz sirve en el navegador y dentro del APK.
- **Proyecto Android** (`android/`): una WebView con un puente nativo que habla con el servidor de IA.
- **Workflow** (`.github/workflows/build-apk.yml`): compila el APK y lo publica en *Releases*.

## Puesta en marcha (una sola vez)

1. Sube este contenido a la rama `main`.
2. En GitHub: **Settings → Pages → Build and deployment → Deploy from a branch → `main` / `/docs`**.
3. Ve a **Actions → Compilar APK → Run workflow** (también corre solo con cada push a `main`).
4. Cuando termine (unos minutos), el sitio estará en <https://mg6022097-pixel.github.io/duck-IA/> y el botón descargará `duck-ia.apk`.

## Cómo se usa

1. Abre el sitio desde el Android, descarga el APK e instálalo.
2. Conecta una IA local (ver abajo).
3. Abre Duck IA y escribe.

### Conectar la IA

| Opción | Dónde corre la IA | Servidor en Ajustes |
|---|---|---|
| A | En el mismo teléfono con Termux (`pkg install ollama`, `ollama serve &`, `ollama pull llama3.2:1b`) | `http://localhost:11434` |
| B | En tu PC, misma red Wi-Fi (`OLLAMA_HOST=0.0.0.0 ollama serve`) | `http://IP-DE-TU-PC:11434` |

La app detecta sola los modelos instalados y los muestra en el selector de arriba.

## Notas

- **Chat en el navegador:** si usas `docs/app/` desde un navegador (no el APK), inicia Ollama con `OLLAMA_ORIGINS=*`. El APK no lo necesita.
- **Firma del APK:** `android/duck-ia.keystore` es una llave fija y pública para que cada versión nueva se instale sobre la anterior. Sirve para uso personal; si algún día publicas en Play Store, crea tu propia llave privada.
- **Compilar en local:** necesitas JDK 17, Android SDK 34 y Gradle 8.10; desde `android/` ejecuta `gradle assembleDebug`. El APK queda en `android/app/build/outputs/apk/debug/`.

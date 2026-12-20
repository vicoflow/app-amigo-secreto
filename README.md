# 🎁 Amigo Secreto

Aplicación web para organizar un **amigo secreto** (intercambio de regalos) sin servidor propio y sin pagar nada:

- **Sitio estático** en GitHub Pages (HTML + CSS + JavaScript, sin frameworks ni compilación).
- **Base de datos**: una hoja de cálculo de Google Sheets.
- **API**: un pequeño script de Google Apps Script vinculado a la hoja.

## ¿Qué hace?

- **Crear una sala**: el organizador escribe el nombre de la sala y la lista de participantes. Se genera un link para compartir.
- **Elegir quién eres**: cada invitado abre el link, selecciona su nombre (se recuerda en su dispositivo) y agrega su **regalo o lista de regalos** (nombre, link opcional y nota opcional). Puede editarlos o eliminarlos.
- **Ver regalos de todos**: botón que abre una lista con todos los participantes y sus regalos. Se actualiza sola cada ~8 segundos.
- **Sortear amigos secretos** (solo el organizador):
  - Nadie puede ser su propio amigo secreto.
  - Todos tienen exactamente un amigo secreto asignado.
  - Cada persona recibe de exactamente una persona (sin repetidos).
  - Se puede **volver a sortear** con confirmación.
- **Cada participante ve únicamente a quién le regala**: pulsa "Ver a quién le regalo" y la aplicación solo le entrega esa asignación. Puede abrir la lista de regalos de esa persona.
- **Panel del organizador**: sortear, volver a sortear, ver todas las asignaciones (con su clave), editar nombre y participantes de la sala.
- **Diseño adaptable** a celular y escritorio.

---

## Estructura del proyecto

```
appAmigoSecreto/
├── index.html                  Página del sitio (GitHub Pages)
├── css/
│   └── estilos.css             Estilos (colores y fuentes en :root)
├── js/
│   ├── config.js               ← aquí pegas la URL de Apps Script
│   └── app.js                  Lógica de la aplicación
├── apps-script/
│   └── Codigo.gs               Script para pegar en Google Sheets (la "API")
└── README.md                   Esta guía
```

---

## Puesta en marcha (una sola vez, ~10 minutos)

Solo necesitas una cuenta de Google (gratis, sin tarjeta) y una cuenta de GitHub.

### Paso 1 · Crear la hoja de cálculo y pegar el script

1. Entra a [sheets.google.com](https://sheets.google.com) y crea una **hoja de cálculo nueva** (por ejemplo, "Amigo Secreto – Base de datos"). No hace falta crear pestañas: el script crea `salas`, `participantes` y `sorteo` automáticamente.
2. En la hoja, abre **Extensiones → Apps Script**.
3. Borra el contenido que aparece por defecto y **pega todo el contenido** del archivo `apps-script/Codigo.gs`.
4. Guarda con el icono del disquete (o `Ctrl+S`). Si te pide nombre para el proyecto, ponle por ejemplo "Amigo Secreto API".
5. **Autoriza el script** (una vez): en el desplegable de funciones (arriba, junto a "Depurar") elige `inicializar` y pulsa **Ejecutar**. Google pedirá permisos:
   - Revisar permisos → elige tu cuenta → **Configuración avanzada** → **Ir a Amigo Secreto API (no seguro)** → **Permitir**.
   - Es un aviso normal al ejecutar scripts propios; el script solo accede a esa hoja de cálculo.
   - En el registro de ejecución debe aparecer `Hojas listas: salas, participantes, sorteo` y en la hoja verás las tres pestañas creadas.

> ¿Prefieres un script independiente? Entonces abre `script.google.com`, crea un proyecto, pega el código y rellena `SPREADSHEET_ID` al inicio de `Codigo.gs` con el ID de tu hoja (lo que hay entre `/d/` y `/edit` en su URL). Lo recomendado es el script vinculado desde **Extensiones → Apps Script**.

### Paso 2 · Implementar el script como aplicación web

1. En el editor de Apps Script, arriba a la derecha: **Implementar → Nueva implementación**.
2. En "Elegir tipo" (icono de engranaje) selecciona **Aplicación web**.
3. Rellena:
   - **Descripción**: `API Amigo Secreto` (opcional).
   - **Ejecutar como**: `Yo (tu correo)`.
   - **Quién tiene acceso**: **Cualquier persona** ← muy importante; si no, los invitados no podrán usarla.
4. Pulsa **Implementar** y autoriza si lo vuelve a pedir.
5. Copia la **URL de la aplicación web** (termina en `/exec`), por ejemplo:
   `https://script.google.com/macros/s/AKfycb.../exec`

> **Si más adelante editas `Codigo.gs`**: debes publicar una nueva versión para que los cambios surtan efecto: **Implementar → Administrar implementaciones → lápiz (Editar) → Versión: Nueva versión → Implementar**. La URL `/exec` se mantiene. (Si usas "Nueva implementación" obtendrás otra URL distinta.)

### Paso 3 · Configurar el sitio

Abre `js/config.js` con un editor de texto y reemplaza el texto de ejemplo por tu URL:

```js
window.CONFIG = {
  APPS_SCRIPT_URL: 'https://script.google.com/macros/s/AKfycb.../exec',
};
```

Guarda el archivo. Puedes probar en tu computadora abriendo `index.html`, o mejor con un servidor local:

```bash
python -m http.server 8000
# y abre http://localhost:8000
```

### Paso 4 · Publicar en GitHub Pages

1. Crea un repositorio **público** en GitHub, por ejemplo `amigo-secreto`.
2. Sube el contenido de esta carpeta a la **raíz** del repositorio (que `index.html` quede en la raíz, junto a las carpetas `css`, `js` y `apps-script`):
   - Con Git:
     ```bash
     git init
     git add .
     git commit -m "Amigo secreto"
     git branch -M main
     git remote add origin https://github.com/TU-USUARIO/amigo-secreto.git
     git push -u origin main
     ```
   - O desde la web de GitHub: **Add file → Upload files**, arrastra `index.html`, `css`, `js`, `apps-script` y `README.md`, y haz commit.
3. En el repositorio: **Settings → Pages → Build and deployment**:
   - **Source**: `Deploy from a branch`
   - **Branch**: `main` y carpeta `/ (root)`
   - **Save**.
4. Espera 1–2 minutos. La URL será:
   `https://TU-USUARIO.github.io/amigo-secreto/`
   (si el repo se llama `TU-USUARIO.github.io`, será directamente `https://TU-USUARIO.github.io/`).
5. Abre esa URL, crea una sala de prueba y comprueba el link en una ventana de incógnito.

> Cada vez que cambies `js/config.js`, `js/app.js` o `css/estilos.css`, sube los cambios al repositorio (`git add . && git commit -m "cambios" && git push`). GitHub Pages se actualiza solo en ~1 minuto.

---

## Cómo se usa

### El organizador (quien crea la sala)

1. Entra a la página, escribe el nombre de la sala y la lista de participantes (mínimo 2, máximo 60). Pulsa **Crear sala y generar link**.
2. Pulsa **Copiar link** y compártelo con el grupo (WhatsApp, Telegram, etc.).
3. Cuando todos hayan anotado sus regalos, ve a tu **Panel del organizador** y pulsa **🎲 Sortear amigos**.
4. Desde ese panel también puedes:
   - **🔁 Volver a sortear**: reemplaza las asignaciones por unas nuevas (pide confirmación).
   - **👁️ Ver asignaciones**: muestra el sorteo completo. Es privado del organizador.
   - **✏️ Editar sala**: cambia el nombre de la sala o la lista de participantes. Si cambias los participantes con un sorteo activo, se pide confirmación y el sorteo se **anula** (los regalos ya anotados se conservan); después debes volver a sortear.

> **Clave de organizador:** al crear la sala, tu navegador guarda una clave privada (`tokenAdmin`) en `localStorage`. Por eso el panel solo aparece en el navegador donde creaste la sala. Si entras desde otro dispositivo o borras los datos del navegador, pulsa **"¿Eres el organizador en otro dispositivo?"** y pega la clave que está en tu hoja de cálculo: pestaña **salas**, columna **D** (`tokenAdmin`).

### Los participantes

1. Abren el link y eligen su nombre en **¿Quién eres?** (se recuerda en su dispositivo).
2. En **Mis regalos** agregan uno o varios regalos con nombre, link opcional y nota opcional.
3. Con **🎁 Ver regalos de todos** ven las listas de todos los participantes (se actualiza automáticamente cada 8 segundos; también hay botón "Actualizar").
4. Cuando el organizador haya sorteado, aparece **👀 Ver a quién le regalo**. Al pulsarlo ven solo el nombre de su amigo secreto y pueden abrir su lista de regalos.
5. La tarjeta **Mi amigo secreto** se actualiza sola cada 15 segundos: si el organizador sortea (o vuelve a sortear) mientras tienes la página abierta, lo verás sin recargar.

---

## Reglas del sorteo (se verifican en el servidor)

El sorteo se ejecuta en Apps Script, nunca en el navegador del participante:

1. **Algoritmo**: se usa el algoritmo de Sattolo (variante de Fisher–Yates) sobre los IDs de los participantes. Produce un ciclo único aleatorio: con 2 o más personas, nadie queda asignado a sí mismo y cada persona da y recibe exactamente una vez.
2. **Validación explícita** antes de guardar: se comprueba que estén todos, que nadie se tenga a sí mismo, que nadie dé dos veces y que nadie reciba de dos personas. Si algo falla, no se guarda nada.
3. **Bloqueo**: `LockService` impide que dos clics o dos pestañas generen dos sorteos a la vez.
4. **Mínimo 2 participantes**. Con 2, el resultado es necesariamente A→B y B→A.
5. **Un sorteo activo por sala**: para sortear de nuevo hay que usar "Volver a sortear" (con confirmación). Si se editan los participantes de una sala ya sorteada, primero hay que confirmar la anulación del sorteo.

### Privacidad: quién ve qué

| Acción | Quién puede llamarla | Qué devuelve |
|---|---|---|
| `obtenerSala` | Cualquiera con el link | Nombre de sala, participantes y sus regalos. **Nunca** el sorteo ni la clave de organizador |
| `obtenerMiAmigo` | Cualquiera con el link + un `idParticipante` | **Solo** la persona asignada a ese participante |
| `verSorteo` | Solo con `tokenAdmin` | La asignación completa (para el panel del organizador) |
| `sortear`, `editarSala` | Solo con `tokenAdmin` | Resumen del sorteo / sala actualizada |

- La asignación completa se guarda en la pestaña `sorteo` de **tu** hoja de cálculo y nunca se envía a los invitados.
- **Importante**: como los participantes eligen su nombre de una lista (sin contraseña), alguien con el link podría seleccionar el nombre de otra persona y ver su asignación o editar sus regalos. La API solo entrega la información de la identidad seleccionada, pero no puede comprobar que de verdad seas esa persona. Para un grupo de confianza y uso sencillo es suficiente; si necesitas más privacidad, habría que añadir un PIN por participante.
- Cualquiera con el link de la sala puede ver la lista de regalos de todos (es una función pedida a propósito).
- El dueño de la hoja de cálculo (tú) puede ver todo, incluido el sorteo completo y las claves.

---

## Estructura de la hoja de cálculo

El script crea y gestiona estas pestañas (no hace falta que las edites a mano):

**`salas`**

| A: idSala | B: nombreSala | C: creada | D: tokenAdmin | E: sorteoRealizado |
|---|---|---|---|---|
| Código público de la sala (10 caracteres) | Nombre | Fecha | Clave privada del organizador | Fecha del último sorteo (vacío si no hay) |

**`participantes`**

| A: idSala | B: idParticipante | C: nombre | D: regalos | E: actualizado |
|---|---|---|---|---|
| Código de sala | ID interno | Nombre visible | Lista de regalos en JSON | Última actualización |

**`sorteo`**

| A: idSala | B: idParticipante (quien regala) | C: idAsignado (a quién le regala) | D: fecha |
|---|---|---|---|

Las columnas de texto están formateadas como texto plano para que Google Sheets no interprete como fórmula un nombre o regalo que empiece por `=`.

---

## Límites y consideraciones

- **Gratis**: GitHub Pages y Google Sheets/Apps Script no tienen costo para este uso. No hay que poner tarjeta.
- **Límites de la aplicación** (configurables): 60 participantes por sala, 2 mínimo, 30 regalos por persona, 80 caracteres por regalo, 300 por link, 160 por nota, 60 por nombre de sala, 40 por nombre de persona.
- **No es tiempo real instantáneo**: las actualizaciones llegan con el refresco automático (cada 8 s en la lista de regalos y cada 15 s en el estado del sorteo) o al pulsar "Actualizar". Para una fiesta o un grupo es más que suficiente.
- **Cuotas de Apps Script**: el plan gratuito de cuentas personales permite miles de ejecuciones al día; de sobra para muchas salas y grupos de decenas de personas.
- **Latencia**: cada acción tarda aproximadamente 0.5–2 segundos porque pasa por Apps Script y Google Sheets.
- **Seguridad de la clave de organizador**: se guarda en `localStorage` del navegador donde creaste la sala. No la compartas. Si alguien la obtiene, puede sortear/editar esa sala; los datos siguen en tu hoja.
- **Los datos viven en tu Google Drive**: si borras la hoja, se borran las salas.

---

## Solución de problemas

| Síntoma | Causa probable y solución |
|---|---|
| La página muestra "Falta conectar la base de datos" | `js/config.js` sigue con el texto `PEGA_AQUI_TU_URL_DE_APPS_SCRIPT` o la URL no empieza por `https://`. Pega la URL `/exec` completa, guarda y vuelve a subir el archivo a GitHub. |
| "No se pudo conectar con el servidor" | La implementación no tiene acceso **Cualquier persona**, o la URL no es la `/exec`, o el script no está implementado como **Aplicación web**. Revisa el paso 2. |
| "El servidor respondió algo inesperado" | Normalmente el script no está bien pegado o se editó y no se publicó una nueva versión. Vuelve a pegar `Codigo.gs`, guarda y crea **Nueva versión** en Implementar → Administrar implementaciones. |
| Cambié el script y no noto los cambios | Falta publicar una **nueva versión** (Implementar → Administrar implementaciones → editar → Nueva versión → Implementar). |
| "No tienes permisos de organizador en esta sala" | Estás en otro navegador/dispositivo o la clave no coincide. Usa "¿Eres el organizador en otro dispositivo?" con la columna `tokenAdmin` de la hoja. |
| "La sala ya tiene un sorteo hecho…" | Alguien intentó cambiar participantes sin anular el sorteo. Usa "Volver a sortear" o "Editar sala" y confirma la anulación. |
| "No encontramos esta sala" | El link está incompleto o pertenece a otra hoja de cálculo. Copia de nuevo el link desde la sala. |
| "El servidor está ocupado en este momento" | Otra persona está guardando o sorteando justo en ese instante. Espera unos segundos y reintenta. |
| Las letras se ven distintas | No cargaron las fuentes de Google; la aplicación funciona igual con las fuentes del sistema. |
| En GitHub Pages sale 404 | Verifica que `index.html` esté en la raíz del repositorio y que Pages esté configurado en la rama `main`, carpeta `/ (root)`. Espera 1–2 minutos tras activarlo. |

---

## Personalización

- **Colores y tipografías**: edita las variables de `:root` al inicio de `css/estilos.css` (`--rojo`, `--verde`, `--dorado`, `--fondo`, `--font-titulo`, `--font-cuerpo`…).
- **Textos**: están en `js/app.js` (vista de inicio, tarjetas, mensajes) y en `index.html` (título y descripción).
- **Límites**: edita `CONFIG` al inicio de `apps-script/Codigo.gs` y, si cambias mínimos/máximos de participantes, también las constantes `MIN_PARTICIPANTES` y `MAX_PARTICIPANTES` en `js/app.js`. Recuerda publicar una nueva versión del script.
- **Nombre de las pestañas**: constante `CONFIG` de `Codigo.gs` (`HOJA_SALAS`, `HOJA_PARTICIPANTES`, `HOJA_SORTEO`).

---

## Notas técnicas

- **Transporte**: las lecturas van por `GET` con JSONP (evita problemas de CORS) y las escrituras por `POST` con cuerpo `text/plain` que contiene JSON (sin preflight CORS). El script responde con `{ ok: true, data }` o `{ ok: false, codigo, error }`.
- **Acciones de la API**: `ping`, `crearSala`, `obtenerSala`, `guardarRegalos`, `editarSala`, `sortear`, `obtenerMiAmigo`, `verSorteo`.
- **Funcionamiento sin conexión**: no aplica; requiere internet para hablar con Google.
- **Navegadores**: Chrome, Edge, Firefox y Safari actuales (móvil y escritorio).

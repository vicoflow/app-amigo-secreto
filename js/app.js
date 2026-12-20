(function () {
  'use strict';

  /* ============================================================
   * Configuración y estado
   * ============================================================ */
  const API_URL = String((window.CONFIG && window.CONFIG.APPS_SCRIPT_URL) || '').trim();
  const MARCA_PLACEHOLDER = 'PEGA_AQUI';
  const CLAVE_IDENTIDAD = 'amigoSecreto:identidad:';
  const CLAVE_ADMIN = 'amigoSecreto:admin:';
  const MIN_PARTICIPANTES = 2;
  const MAX_PARTICIPANTES = 60;
  const MAX_NOMBRE = 40;
  const INTERVALO_REGALOS = 8000;
  const INTERVALO_ESTADO = 15000;

  const state = {
    roomId: null,
    room: null,
    identityId: null,
    adminToken: null,
    loading: false,
    pageError: null, // { mensaje, codigo }
    editingGiftId: null,
    friend: { status: 'idle', asignado: null, error: '' },
    sorting: false,
    toastAlCargar: '',
    pollTimer: null,
    giftsModal: {
      open: false,
      el: null,
      timer: null,
      room: null,
      loading: false,
      actualizando: false,
      error: '',
      lastUpdate: null,
      focusId: null,
      ultimaFirma: ''
    }
  };

  let app = null;
  let contadorModal = 0;
  const modales = [];

  /* ============================================================
   * Utilidades generales
   * ============================================================ */
  function escapeHtml(valor) {
    return String(valor === null || valor === undefined ? '' : valor).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  const escapeAttr = escapeHtml;

  function uid(prefijo) {
    let aleatorio = '';
    try {
      const arr = new Uint32Array(2);
      crypto.getRandomValues(arr);
      aleatorio = arr[0].toString(36) + arr[1].toString(36);
    } catch (err) {
      aleatorio = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    }
    return prefijo + aleatorio.replace(/[^a-z0-9]/g, '').slice(0, 14);
  }

  function esConfiguracionValida() {
    return !!API_URL && API_URL.indexOf(MARCA_PLACEHOLDER) === -1 && /^https?:\/\//i.test(API_URL);
  }

  function mostrarError(el, mensaje) {
    if (!el) return;
    el.textContent = mensaje;
    el.hidden = false;
  }

  function ocultarError(el) {
    if (!el) return;
    el.textContent = '';
    el.hidden = true;
  }

  function leerStorage(clave) {
    try { return window.localStorage.getItem(clave); } catch (err) { return null; }
  }

  function guardarStorage(clave, valor) {
    try { window.localStorage.setItem(clave, valor); } catch (err) { /* modo privado u otro */ }
  }

  function borrarStorage(clave) {
    try { window.localStorage.removeItem(clave); } catch (err) { /* nada */ }
  }

  function claveIdentidad(idSala) { return CLAVE_IDENTIDAD + idSala; }
  function claveAdmin(idSala) { return CLAVE_ADMIN + idSala; }

  function formatearHora(fecha) {
    const d = fecha instanceof Date ? fecha : new Date(fecha);
    if (isNaN(d.getTime())) return '';
    try {
      return d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch (err) {
      return d.toISOString().slice(11, 19);
    }
  }

  function formatearFecha(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    try {
      return d.toLocaleString('es-ES', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch (err) {
      return d.toISOString().slice(0, 16).replace('T', ' ');
    }
  }

  function urlRelativaSala(idSala) {
    return location.pathname + '?sala=' + encodeURIComponent(idSala);
  }

  function urlCompletaSala(idSala) {
    return new URL(urlRelativaSala(idSala), location.href).href;
  }

  function extraerCodigoSala(texto) {
    let t = String(texto || '').trim();
    if (!t) return '';
    try {
      if (/^(https?:\/\/|file:\/\/)/i.test(t)) {
        const u = new URL(t);
        const p = u.searchParams.get('sala');
        if (p) return p.trim();
      }
    } catch (err) { /* no era una URL completa */ }
    const m = t.match(/[?&]sala=([^&#\s]+)/i);
    if (m) {
      try { return decodeURIComponent(m[1]).trim(); } catch (err) { return m[1].trim(); }
    }
    return t.replace(/[^A-Za-z0-9]/g, '');
  }

  function normalizarLinkCliente(valor) {
    let s = String(valor || '').trim();
    if (!s) return '';
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    if (/\s/.test(s) || /["'<>]/.test(s)) return '';
    try {
      const u = new URL(s);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      if (!u.hostname || u.hostname.indexOf('.') === -1) return '';
      return s;
    } catch (err) {
      return '';
    }
  }

  function validarParticipantesCliente(nombres) {
    const limpios = nombres.map(function (n) { return String(n || '').replace(/\s+/g, ' ').trim(); }).filter(Boolean);
    if (limpios.length < MIN_PARTICIPANTES) return 'Agrega al menos ' + MIN_PARTICIPANTES + ' participantes.';
    if (limpios.length > MAX_PARTICIPANTES) return 'El máximo es ' + MAX_PARTICIPANTES + ' participantes.';
    const vistos = Object.create(null);
    for (let i = 0; i < limpios.length; i++) {
      const n = limpios[i];
      if (n.length > MAX_NOMBRE) return '“' + n.slice(0, 24) + '…” es demasiado largo (máximo ' + MAX_NOMBRE + ' caracteres).';
      const clave = n.toLocaleLowerCase('es');
      if (vistos[clave]) return 'El nombre “' + n + '” está repetido. Cada participante debe tener un nombre distinto.';
      vistos[clave] = true;
    }
    return '';
  }

  /* ============================================================
   * API (JSONP para lecturas, POST para escrituras)
   * ============================================================ */
  function ApiError(mensaje, codigo) {
    this.name = 'ApiError';
    this.message = mensaje || 'Ocurrió un error.';
    this.codigo = codigo || 'ERROR';
  }
  ApiError.prototype = Object.create(Error.prototype);
  ApiError.prototype.constructor = ApiError;

  function apiGet(accion, datos) {
    return new Promise(function (resolve, reject) {
      let url;
      try {
        url = new URL(API_URL);
      } catch (err) {
        reject(new ApiError('La URL de Apps Script no es válida. Revisa js/config.js.', 'CONFIG'));
        return;
      }
      const cb = '__amigoSecretoCb' + Math.random().toString(36).slice(2) + Date.now().toString(36);
      url.searchParams.set('accion', accion);
      url.searchParams.set('datos', JSON.stringify(datos || {}));
      url.searchParams.set('callback', cb);
      url.searchParams.set('_', Date.now().toString(36) + Math.random().toString(36).slice(2, 7));

      const script = document.createElement('script');
      let terminado = false;

      function limpiar() {
        try { delete window[cb]; } catch (err) { window[cb] = undefined; }
        if (script.parentNode) script.parentNode.removeChild(script);
        clearTimeout(temporizador);
      }

      const temporizador = setTimeout(function () {
        if (terminado) return;
        terminado = true;
        limpiar();
        reject(new ApiError('El servidor tardó demasiado en responder. Inténtalo de nuevo.', 'TIMEOUT'));
      }, 25000);

      window[cb] = function (res) {
        if (terminado) return;
        terminado = true;
        limpiar();
        if (res && res.ok) resolve(res.data);
        else reject(new ApiError((res && res.error) || 'Ocurrió un error.', (res && res.codigo) || 'ERROR'));
      };

      script.onerror = function () {
        if (terminado) return;
        terminado = true;
        limpiar();
        reject(new ApiError('No se pudo conectar con el servidor. Revisa tu conexión o la URL de Apps Script.', 'RED'));
      };

      script.async = true;
      script.src = url.toString();
      document.head.appendChild(script);
    });
  }

  async function apiPost(accion, datos) {
    let respuesta;
    try {
      respuesta = await fetch(API_URL, {
        method: 'POST',
        redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ accion: accion, datos: datos || {} })
      });
    } catch (err) {
      throw new ApiError('No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.', 'RED');
    }
    let json;
    try {
      json = await respuesta.json();
    } catch (err) {
      throw new ApiError('El servidor respondió algo inesperado. Revisa la implementación de Apps Script.', 'RESPUESTA');
    }
    if (json && json.ok) return json.data;
    throw new ApiError((json && json.error) || 'Ocurrió un error.', (json && json.codigo) || 'ERROR');
  }

  /* ============================================================
   * Toast, portapapeles y modales
   * ============================================================ */
  let toastTimer = null;

  function toast(mensaje, tipo) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = mensaje;
    el.className = 'toast toast--visible ' + (tipo === 'error' ? 'toast--error' : 'toast--ok');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.remove('toast--visible');
    }, 4000);
  }

  async function copiarAlPortapapeles(texto) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(texto);
        return true;
      }
    } catch (err) { /* probamos el método clásico */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = texto;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (err) {
      return false;
    }
  }

  /**
   * Abre un modal accesible. Devuelve { el, cerrar }.
   */
  function abrirModal(opciones) {
    const opts = opciones || {};
    const id = 'modal-titulo-' + (++contadorModal);
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.style.zIndex = String(1000 + modales.length * 10);
    wrap.innerHTML =
      '<div class="modal ' + (opts.clase || '') + ' modal-' + (opts.ancho || 'normal') + '" role="dialog" aria-modal="true" aria-labelledby="' + id + '">' +
        '<div class="modal-head">' +
          '<h2 id="' + id + '">' + escapeHtml(opts.titulo || '') + '</h2>' +
          '<button type="button" class="icon-btn" data-modal-cerrar aria-label="Cerrar" title="Cerrar">✕</button>' +
        '</div>' +
        '<div class="modal-body">' + (opts.cuerpo || '') + '</div>' +
      '</div>';

    const modal = {
      el: wrap,
      cerrado: false,
      cerrar: function () {
        if (modal.cerrado) return;
        modal.cerrado = true;
        const idx = modales.indexOf(modal);
        if (idx >= 0) modales.splice(idx, 1);
        if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
        if (modales.length === 0) document.body.classList.remove('modal-abierto');
        if (typeof opts.onCerrar === 'function') opts.onCerrar();
      }
    };

    wrap.addEventListener('mousedown', function (e) {
      if (e.target === wrap) modal.cerrar();
    });
    const btnCerrar = wrap.querySelector('[data-modal-cerrar]');
    if (btnCerrar) btnCerrar.addEventListener('click', function () { modal.cerrar(); });

    document.getElementById('modal-root').appendChild(wrap);
    document.body.classList.add('modal-abierto');
    modales.push(modal);

    setTimeout(function () {
      if (modal.cerrado) return;
      const foco = wrap.querySelector('[autofocus]') ||
        wrap.querySelector('input:not([type="hidden"]):not([readonly]), textarea') ||
        wrap.querySelector('.modal-actions .btn') ||
        wrap.querySelector('.modal-head button');
      if (foco) {
        try { foco.focus(); } catch (err) { /* nada */ }
      }
    }, 40);

    return modal;
  }

  function cerrarTodosLosModales() {
    const copia = modales.slice();
    for (let i = copia.length - 1; i >= 0; i--) {
      try { copia[i].cerrar(); } catch (err) { /* nada */ }
    }
  }

  function confirmar(opciones) {
    const opts = opciones || {};
    return new Promise(function (resolve) {
      let decidido = false;
      const modal = abrirModal({
        titulo: opts.titulo || 'Confirmar',
        ancho: 'pequeno',
        cuerpo:
          '<p class="confirm-text">' + escapeHtml(opts.mensaje || '') + '</p>' +
          '<div class="modal-actions">' +
            '<button type="button" class="btn btn-ghost" data-confirm-no>' + escapeHtml(opts.textoCancelar || 'Cancelar') + '</button>' +
            '<button type="button" class="btn ' + (opts.peligro ? 'btn-danger' : 'btn-primary') + '" data-confirm-si>' + escapeHtml(opts.textoOk || 'Confirmar') + '</button>' +
          '</div>',
        onCerrar: function () {
          if (!decidido) {
            decidido = true;
            resolve(false);
          }
        }
      });
      const si = modal.el.querySelector('[data-confirm-si]');
      const no = modal.el.querySelector('[data-confirm-no]');
      if (si) si.addEventListener('click', function () { decidido = true; modal.cerrar(); resolve(true); });
      if (no) no.addEventListener('click', function () { decidido = true; modal.cerrar(); resolve(false); });
    });
  }

  /* ============================================================
   * Filas de participantes (crear sala y editar sala)
   * ============================================================ */
  function crearFilaParticipante(valor, id) {
    const fila = document.createElement('div');
    fila.className = 'participant-row';
    if (id) fila.dataset.id = id;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'input participante-nombre';
    input.maxLength = MAX_NOMBRE;
    input.placeholder = 'Nombre';
    input.autocomplete = 'off';
    input.setAttribute('aria-label', 'Nombre del participante');
    input.value = valor || '';

    const boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'icon-btn remove-participante';
    boton.title = 'Quitar participante';
    boton.setAttribute('aria-label', 'Quitar participante');
    boton.textContent = '✕';

    fila.appendChild(input);
    fila.appendChild(boton);
    return fila;
  }

  function actualizarBotonesQuitar(cont) {
    if (!cont) return;
    const filas = cont.querySelectorAll('.participant-row');
    const ocultar = filas.length <= MIN_PARTICIPANTES;
    cont.querySelectorAll('.remove-participante').forEach(function (b) { b.hidden = ocultar; });
  }

  /* ============================================================
   * Vistas: configuración pendiente, inicio, carga y error
   * ============================================================ */
  function htmlCabecera() {
    return (
      '<header class="topbar">' +
        '<a class="brand" href="' + escapeAttr(location.pathname) + '" data-action="ir-inicio">🎁 <span>Amigo Secreto</span></a>' +
        '<span class="topbar-tag">Gratis · Sin registros</span>' +
      '</header>'
    );
  }

  function vistaConfigError() {
    return (
      htmlCabecera() +
      '<main class="home">' +
        '<section class="card config-card">' +
          '<div class="error-icon">⚙️</div>' +
          '<h1>Falta conectar la base de datos</h1>' +
          '<p>Esta página necesita la URL de tu implementación de Google Apps Script. Solo se configura una vez:</p>' +
          '<ol>' +
            '<li>Abre tu hoja de cálculo en Google Sheets, ve a <strong>Extensiones → Apps Script</strong> y pega el contenido de <code>apps-script/Codigo.gs</code>.</li>' +
            '<li>Implementa como <strong>Aplicación web</strong> con acceso para <strong>cualquier persona</strong> y copia la URL que termina en <code>/exec</code>.</li>' +
            '<li>Pega esa URL en <code>js/config.js</code>, dentro de <code>APPS_SCRIPT_URL</code>. Guarda, sube los cambios y vuelve a cargar esta página.</li>' +
          '</ol>' +
          '<p class="hint">En el archivo <code>README.md</code> tienes la guía paso a paso.</p>' +
        '</section>' +
      '</main>' +
      '<footer class="footer">Hecho para organizar tu amigo secreto 🎄</footer>'
    );
  }

  function renderHome() {
    document.title = 'Amigo Secreto 🎁 | Crea tu sala y sortea';
    app.innerHTML =
      htmlCabecera() +
      '<main class="home">' +
        '<section class="hero">' +
          '<p class="eyebrow">Amigo secreto fácil y sin registros</p>' +
          '<h1>Crea tu sala, comparte el link y <span class="hl">¡a regalar!</span></h1>' +
          '<p class="lead">Cada persona elige su nombre y anota sus regalos. El organizador hace el sorteo y cada quien descubre en privado a quién le regala. Todos pueden ver la lista de regalos de todos.</p>' +
          '<div class="hero-pills">' +
            '<span>🎁 Listas de regalos</span>' +
            '<span>🎲 Sorteo justo, sin autoasignaciones</span>' +
            '<span>🤫 Cada quien ve solo su amigo</span>' +
          '</div>' +
        '</section>' +

        '<section class="card create-card">' +
          '<h2>Crear una sala</h2>' +
          '<form id="form-crear" novalidate>' +
            '<label class="field">' +
              '<span>Nombre de la sala <small>(opcional)</small></span>' +
              '<input type="text" id="sala-nombre" class="input" maxlength="60" placeholder="Ej.: Amigos de la oficina" autocomplete="off">' +
            '</label>' +
            '<div class="field">' +
              '<span>Participantes</span>' +
              '<div id="participantes-home" class="participant-list"></div>' +
              '<button type="button" class="btn btn-ghost btn-sm add-part" data-action="add-participante-home">＋ Agregar participante</button>' +
            '</div>' +
            '<p class="form-error" id="crear-error" hidden></p>' +
            '<button type="submit" class="btn btn-primary btn-lg btn-block" id="btn-crear">Crear sala y generar link</button>' +
            '<p class="hint center">Mínimo 2 participantes. Después podrás editarlos desde tu panel de organizador.</p>' +
          '</form>' +
        '</section>' +

        '<section class="card code-card">' +
          '<h2>¿Ya tienes un link o código?</h2>' +
          '<form id="form-codigo" class="code-form" novalidate>' +
            '<input type="text" id="codigo-sala" class="input" placeholder="Pega el link o el código de la sala" autocomplete="off" aria-label="Link o código de la sala">' +
            '<button type="submit" class="btn btn-secondary">Entrar</button>' +
          '</form>' +
          '<p class="form-error" id="codigo-error" hidden></p>' +
        '</section>' +
      '</main>' +
      '<footer class="footer">Hecho para organizar tu amigo secreto 🎄</footer>';

    const cont = document.getElementById('participantes-home');
    cont.appendChild(crearFilaParticipante('', ''));
    cont.appendChild(crearFilaParticipante('', ''));
    actualizarBotonesQuitar(cont);
  }

  function vistaErrorSala() {
    const err = state.pageError || { mensaje: 'Ocurrió un error.', codigo: '' };
    return (
      htmlCabecera() +
      '<main class="home">' +
        '<section class="card error-card">' +
          '<div class="error-icon">😕</div>' +
          '<h1>No pudimos abrir la sala</h1>' +
          '<p>' + escapeHtml(err.mensaje) + '</p>' +
          '<div class="btn-row center">' +
            '<button type="button" class="btn btn-primary" data-action="reintentar-carga">Reintentar</button>' +
            '<button type="button" class="btn btn-ghost" data-action="ir-inicio">Volver al inicio</button>' +
          '</div>' +
        '</section>' +
      '</main>' +
      '<footer class="footer">Hecho para organizar tu amigo secreto 🎄</footer>'
    );
  }

  /* ============================================================
   * Vistas de la sala
   * ============================================================ */
  function participanteActual() {
    if (!state.room || !state.identityId) return null;
    for (let i = 0; i < state.room.participantes.length; i++) {
      if (state.room.participantes[i].id === state.identityId) return state.room.participantes[i];
    }
    return null;
  }

  function resumenSalaHtml() {
    const sala = state.room;
    if (!sala) return '';
    const n = sala.participantes.length;
    const hecho = !!sala.sorteoRealizado;
    return n + (n === 1 ? ' participante' : ' participantes') + ' · ' + (hecho ? 'Sorteo realizado' : 'Sorteo pendiente');
  }

  function actualizarResumenSala() {
    const el = document.getElementById('resumen-sala');
    if (el) el.textContent = resumenSalaHtml();
  }

  function renderIdentidadHtml() {
    const sala = state.room;
    const elegido = participanteActual();
    let chips = '';
    for (let i = 0; i < sala.participantes.length; i++) {
      const p = sala.participantes[i];
      const activo = p.id === state.identityId;
      chips +=
        '<button type="button" class="chip' + (activo ? ' is-active' : '') + '" data-action="elegir-identidad" data-id="' + escapeAttr(p.id) + '" aria-pressed="' + (activo ? 'true' : 'false') + '">' +
          (activo ? '✓ ' : '') + escapeHtml(p.nombre) +
        '</button>';
    }
    let pie;
    if (elegido) {
      pie = 'Estás participando como <strong>' + escapeHtml(elegido.nombre) + '</strong>. ' +
        '<button type="button" class="link-btn" data-action="olvidar-identidad">No soy ' + escapeHtml(elegido.nombre) + '</button>';
    } else {
      pie = 'Selecciona tu nombre para agregar tus regalos y ver tu amigo secreto. Tu elección se recuerda en este dispositivo.';
    }
    return (
      '<div class="card-head">' +
        '<h2>¿Quién eres?</h2>' +
        (elegido ? '<span class="badge badge-ok">Eres ' + escapeHtml(elegido.nombre) + '</span>' : '<span class="badge">Elige tu nombre</span>') +
      '</div>' +
      '<div class="chips">' + chips + '</div>' +
      '<p class="hint">' + pie + '</p>'
    );
  }

  function renderListaRegalosPropiaHtml(yo) {
    if (!yo.regalos.length) {
      return '<div class="empty-state small"><div class="empty-icon">🎁</div><p>Aún no has agregado regalos. Agrega el primero aquí abajo.</p></div>';
    }
    let html = '<ul class="own-gift-list">';
    for (let i = 0; i < yo.regalos.length; i++) {
      const g = yo.regalos[i];
      const linkOk = g.link && /^https?:\/\//i.test(g.link);
      html +=
        '<li class="gift-item">' +
          '<div class="gift-main">' +
            '<p class="gift-text">' + escapeHtml(g.texto) + '</p>' +
            (linkOk ? '<a class="gift-link" href="' + escapeAttr(g.link) + '" target="_blank" rel="noopener noreferrer">🔗 Ver regalo</a>' : '') +
            (g.nota ? '<p class="gift-note">' + escapeHtml(g.nota) + '</p>' : '') +
          '</div>' +
          '<div class="gift-actions">' +
            '<button type="button" class="icon-btn" data-action="editar-regalo" data-id="' + escapeAttr(g.id) + '" title="Editar" aria-label="Editar regalo">✏️</button>' +
            '<button type="button" class="icon-btn" data-action="eliminar-regalo" data-id="' + escapeAttr(g.id) + '" title="Eliminar" aria-label="Eliminar regalo">🗑️</button>' +
          '</div>' +
        '</li>';
    }
    html += '</ul>';
    return html;
  }

  function renderMisRegalosHtml() {
    const yo = participanteActual();
    const titulo = '<div class="card-head"><h2>Mis regalos</h2>' +
      (yo ? '<span class="badge">' + yo.regalos.length + (yo.regalos.length === 1 ? ' regalo' : ' regalos') + '</span>' : '') +
      '</div>';
    if (!yo) {
      return titulo +
        '<div class="empty-state">' +
          '<div class="empty-icon">🎁</div>' +
          '<p>Elige tu nombre arriba para agregar tu lista de regalos.</p>' +
        '</div>';
    }
    let editando = null;
    if (state.editingGiftId) {
      for (let i = 0; i < yo.regalos.length; i++) {
        if (yo.regalos[i].id === state.editingGiftId) { editando = yo.regalos[i]; break; }
      }
    }
    return (
      titulo +
      renderListaRegalosPropiaHtml(yo) +
      '<form id="form-regalo" class="gift-form" novalidate>' +
        '<label class="field">' +
          '<span>Regalo o sorpresa</span>' +
          '<input type="text" id="gift-texto" class="input" maxlength="80" placeholder="Ej.: Audífonos inalámbricos" autocomplete="off" value="' + (editando ? escapeAttr(editando.texto) : '') + '">' +
        '</label>' +
        '<div class="field-row">' +
          '<label class="field">' +
            '<span>Link <small>(opcional)</small></span>' +
            '<input type="text" id="gift-link" class="input" maxlength="300" placeholder="https://..." autocomplete="off" inputmode="url" value="' + (editando ? escapeAttr(editando.link || '') : '') + '">' +
          '</label>' +
          '<label class="field">' +
            '<span>Nota <small>(opcional)</small></span>' +
            '<input type="text" id="gift-nota" class="input" maxlength="160" placeholder="Talla, color, detalles…" autocomplete="off" value="' + (editando ? escapeAttr(editando.nota || '') : '') + '">' +
          '</label>' +
        '</div>' +
        '<p class="form-error" id="gift-error" hidden></p>' +
        '<div class="btn-row">' +
          '<button type="submit" class="btn btn-primary" id="btn-guardar-regalo">' + (editando ? 'Guardar cambios' : '＋ Agregar regalo') + '</button>' +
          (editando ? '<button type="button" class="btn btn-ghost" data-action="cancelar-edicion-regalo">Cancelar</button>' : '') +
        '</div>' +
      '</form>'
    );
  }

  function renderAmigoCardHtml() {
    const sala = state.room;
    const amigo = state.friend;
    const sorteoHecho = !!(sala && sala.sorteoRealizado);
    let cuerpo = '';

    if (!sorteoHecho) {
      cuerpo =
        '<div class="empty-state">' +
          '<div class="empty-icon">🎲</div>' +
          '<p><strong>El sorteo aún no se ha hecho.</strong></p>' +
          '<p class="muted">' +
            (state.adminToken
              ? 'Cuando todos hayan agregado sus regalos, haz el sorteo desde tu panel de organizador.'
              : 'El organizador de la sala debe hacer el sorteo. Esta tarjeta se actualizará sola.') +
          '</p>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-action="refrescar-sala">↻ Actualizar estado</button>' +
        '</div>';
    } else if (!state.identityId) {
      cuerpo =
        '<div class="empty-state">' +
          '<div class="empty-icon">👀</div>' +
          '<p>Elige tu nombre arriba para ver <strong>a quién le regalas</strong>.</p>' +
        '</div>';
    } else if (amigo.status === 'loading') {
      cuerpo =
        '<div class="empty-state">' +
          '<div class="spinner"></div>' +
          '<p>Buscando a tu amigo secreto…</p>' +
        '</div>';
    } else if (amigo.status === 'revelado' && amigo.asignado) {
      cuerpo =
        '<div class="reveal">' +
          '<p class="reveal-label">🎉 Le regalas a…</p>' +
          '<p class="reveal-name">' + escapeHtml(amigo.asignado.nombre) + '</p>' +
          '<p class="muted">Solo tú puedes ver esta asignación.</p>' +
          '<div class="btn-row">' +
            '<button type="button" class="btn btn-primary" data-action="ver-regalos-de" data-id="' + escapeAttr(amigo.asignado.id) + '">Ver su lista de regalos</button>' +
            '<button type="button" class="btn btn-ghost" data-action="ocultar-amigo">Ocultar</button>' +
          '</div>' +
        '</div>';
    } else if (amigo.status === 'error') {
      cuerpo =
        '<div class="empty-state">' +
          '<p class="inline-error">' + escapeHtml(amigo.error || 'No se pudo obtener tu amigo secreto.') + '</p>' +
          '<button type="button" class="btn btn-secondary" data-action="revelar-amigo">Reintentar</button>' +
        '</div>';
    } else {
      const pendiente = amigo.status === 'pendiente';
      cuerpo =
        '<div class="empty-state">' +
          '<div class="empty-icon">🤫</div>' +
          '<p>El sorteo ya está hecho. Pulsa el botón para descubrir a tu amigo secreto.</p>' +
          '<button type="button" class="btn btn-festive btn-lg" data-action="revelar-amigo">👀 Ver a quién le regalo</button>' +
          (pendiente ? '<p class="inline-error">No encontramos tu asignación. Pide al organizador que vuelva a sortear.</p>' : '') +
        '</div>';
    }

    return (
      '<div class="card-head">' +
        '<h2>Mi amigo secreto</h2>' +
        '<span class="badge' + (sorteoHecho ? ' badge-ok' : '') + '">' + (sorteoHecho ? 'Sorteo realizado' : 'Pendiente') + '</span>' +
      '</div>' +
      cuerpo
    );
  }

  function renderOrganizadorCardHtml() {
    if (!state.adminToken || !state.room) return '';
    const sala = state.room;
    const n = sala.participantes.length;
    const hecho = !!sala.sorteoRealizado;
    return (
      '<section class="card organizer" id="zona-organizador">' +
        '<div class="card-head">' +
          '<h2>Panel del organizador</h2>' +
          '<span class="badge badge-admin">Solo tú lo ves</span>' +
        '</div>' +
        '<div class="org-stats">' +
          '<div class="stat"><span class="stat-num">' + n + '</span><span class="stat-label">participantes</span></div>' +
          '<div class="stat"><span class="stat-num">' + (hecho ? '✓' : '—') + '</span><span class="stat-label">' + (hecho ? 'sorteo realizado' : 'sorteo pendiente') + '</span></div>' +
        '</div>' +
        (hecho
          ? '<p class="muted">Último sorteo: ' + escapeHtml(formatearFecha(sala.sorteoRealizado)) + '</p>'
          : '<p class="muted">Cuando todos hayan agregado sus regalos, haz el sorteo. Cada persona verá únicamente su propia asignación.</p>') +
        '<div class="btn-row">' +
          '<button type="button" class="btn btn-festive" data-action="sortear"' + (state.sorting ? ' disabled' : '') + '>' +
            (state.sorting ? 'Sorteando…' : (hecho ? '🔁 Volver a sortear' : '🎲 Sortear amigos')) +
          '</button>' +
          (hecho ? '<button type="button" class="btn btn-secondary" data-action="ver-asignaciones">👁️ Ver asignaciones</button>' : '') +
          '<button type="button" class="btn btn-ghost" data-action="editar-sala">✏️ Editar sala</button>' +
        '</div>' +
        '<p class="hint">Las asignaciones completas solo se muestran aquí, con tu clave de organizador. Los participantes únicamente ven la suya.</p>' +
      '</section>'
    );
  }

  function renderRoom() {
    const sala = state.room;
    document.title = sala.nombreSala + ' · Amigo Secreto';

    app.innerHTML =
      htmlCabecera() +
      '<main class="room">' +
        '<section class="card room-head">' +
          '<div class="room-title">' +
            '<p class="eyebrow">Sala</p>' +
            '<h1>' + escapeHtml(sala.nombreSala) + '</h1>' +
            '<p class="muted" id="resumen-sala">' + escapeHtml(resumenSalaHtml()) + '</p>' +
          '</div>' +
          '<div class="share">' +
            '<label for="link-sala" class="share-label">Link para invitar</label>' +
            '<div class="share-row">' +
              '<input id="link-sala" class="input" type="text" readonly value="' + escapeAttr(urlCompletaSala(sala.idSala)) + '" aria-label="Link para invitar a la sala">' +
              '<button type="button" class="btn btn-primary" data-action="copiar-link">Copiar link</button>' +
            '</div>' +
          '</div>' +
        '</section>' +

        '<section class="card identity-card">' + renderIdentidadHtml() + '</section>' +

        '<section class="card gifts-cta">' +
          '<div>' +
            '<h2>¿Sin ideas para regalar?</h2>' +
            '<p class="muted">Mira la lista de regalos de todos los participantes.</p>' +
          '</div>' +
          '<button type="button" class="btn btn-festive btn-lg" data-action="ver-regalos">🎁 Ver regalos de todos</button>' +
        '</section>' +

        '<div class="grid-2">' +
          '<section class="card" id="zona-mis-regalos">' + renderMisRegalosHtml() + '</section>' +
          '<section class="card" id="zona-amigo">' + renderAmigoCardHtml() + '</section>' +
        '</div>' +

        (state.adminToken ? renderOrganizadorCardHtml() : '') +

        (state.adminToken
          ? ''
          : '<p class="admin-recuperar"><button type="button" class="link-btn" data-action="ingresar-admin">¿Eres el organizador en otro dispositivo?</button></p>') +
      '</main>' +
      '<footer class="footer">Hecho para organizar tu amigo secreto 🎄</footer>';
  }

  function refrescarZonaAmigo() {
    const el = document.getElementById('zona-amigo');
    if (el && state.room) el.outerHTML = '<section class="card" id="zona-amigo">' + renderAmigoCardHtml() + '</section>';
  }

  function refrescarZonaOrganizador() {
    const el = document.getElementById('zona-organizador');
    if (!el) return;
    if (!state.adminToken || !state.room) {
      el.remove();
      return;
    }
    el.outerHTML = renderOrganizadorCardHtml();
  }

  function render() {
    if (!app) return;
    if (!esConfiguracionValida()) {
      document.title = 'Configuración pendiente · Amigo Secreto';
      app.innerHTML = vistaConfigError();
      return;
    }
    if (!state.roomId) {
      renderHome();
      return;
    }
    if (state.loading) {
      document.title = 'Cargando sala… · Amigo Secreto';
      app.innerHTML =
        htmlCabecera() +
        '<main class="room">' +
          '<section class="card loading-card">' +
            '<div class="spinner"></div>' +
            '<p>Cargando sala…</p>' +
          '</section>' +
        '</main>';
      return;
    }
    if (state.pageError) {
      document.title = 'Sala no disponible · Amigo Secreto';
      app.innerHTML = vistaErrorSala();
      return;
    }
    if (!state.room) {
      renderHome();
      return;
    }
    renderRoom();
  }

  /* ============================================================
   * Carga de la sala y sincronización
   * ============================================================ */
  function aplicarSala(data) {
    state.room = data;
    state.roomId = data.idSala;

    let ident = leerStorage(claveIdentidad(data.idSala));
    if (ident && !data.participantes.some(function (p) { return p.id === ident; })) {
      borrarStorage(claveIdentidad(data.idSala));
      ident = null;
    }
    state.identityId = ident;
    state.adminToken = leerStorage(claveAdmin(data.idSala)) || null;
    state.editingGiftId = null;
    state.sorting = false;
    state.friend = { status: 'idle', asignado: null, error: '' };
    state.pageError = null;
  }

  async function cargarSalaActual() {
    const solicitada = state.roomId;
    try {
      const data = await apiGet('obtenerSala', { idSala: solicitada });
      if (state.roomId !== solicitada) return;
      aplicarSala(data);
      state.loading = false;
      render();
      iniciarPollSala();
      if (state.toastAlCargar) {
        toast(state.toastAlCargar);
        state.toastAlCargar = '';
      }
    } catch (err) {
      if (state.roomId !== solicitada) return;
      state.loading = false;
      state.room = null;
      state.pageError = {
        mensaje: (err && err.message) || 'No se pudo cargar la sala.',
        codigo: (err && err.codigo) || ''
      };
      render();
    }
  }

  function detenerPollSala() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function iniciarPollSala() {
    detenerPollSala();
    state.pollTimer = setInterval(async function () {
      if (!state.room || state.loading || document.hidden || modales.length > 0) return;
      const idSala = state.roomId;
      try {
        const sala = await apiGet('obtenerSala', { idSala: idSala });
        if (!state.room || state.roomId !== idSala) return;
        const antes = state.room.sorteoRealizado || '';
        const despues = sala.sorteoRealizado || '';
        if (antes !== despues) {
          state.room.sorteoRealizado = despues;
          state.friend = { status: 'idle', asignado: null, error: '' };
          refrescarZonaAmigo();
          refrescarZonaOrganizador();
          actualizarResumenSala();
          if (despues) toast('🎲 ¡El sorteo ya está listo!');
        }
      } catch (err) { /* el refresco automático es silencioso */ }
    }, INTERVALO_ESTADO);
  }

  async function refrescarSalaCompleta() {
    if (!state.roomId) return;
    try {
      const data = await apiGet('obtenerSala', { idSala: state.roomId });
      if (!state.roomId) return;
      aplicarSala(data);
      render();
      toast('Sala actualizada ✅');
    } catch (err) {
      toast((err && err.message) || 'No se pudo actualizar la sala.', 'error');
    }
  }

  /* ============================================================
   * Acciones: crear sala, entrar con código, identidad
   * ============================================================ */
  function navegarA(url, reemplazar) {
    if (reemplazar) history.replaceState({}, '', url);
    else history.pushState({}, '', url);
    iniciarRuta();
  }

  async function manejarCrearSala() {
    const btn = document.getElementById('btn-crear');
    if (btn && btn.disabled) return;
    const errorEl = document.getElementById('crear-error');
    ocultarError(errorEl);
    const nombreInput = document.getElementById('sala-nombre');
    const nombreSala = nombreInput ? nombreInput.value.trim() : '';
    const inputs = Array.from(document.querySelectorAll('#participantes-home .participante-nombre'));
    const participantes = inputs.map(function (i) { return i.value.trim(); }).filter(Boolean);
    const problema = validarParticipantesCliente(participantes);
    if (problema) {
      mostrarError(errorEl, problema);
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Creando sala…';
    }
    try {
      const data = await apiPost('crearSala', { nombreSala: nombreSala || 'Amigo Secreto', participantes: participantes });
      guardarStorage(claveAdmin(data.idSala), data.tokenAdmin);
      state.toastAlCargar = '¡Sala creada! Ya puedes compartir el link.';
      navegarA(urlRelativaSala(data.idSala));
    } catch (err) {
      mostrarError(errorEl, (err && err.message) || 'No se pudo crear la sala. Inténtalo de nuevo.');
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Crear sala y generar link';
      }
    }
  }

  function manejarEntrarCodigo() {
    const input = document.getElementById('codigo-sala');
    const errorEl = document.getElementById('codigo-error');
    ocultarError(errorEl);
    const codigo = extraerCodigoSala(input ? input.value : '');
    if (!codigo) {
      mostrarError(errorEl, 'Escribe o pega el link o el código de la sala.');
      if (input) input.focus();
      return;
    }
    navegarA(urlRelativaSala(codigo));
  }

  function manejarElegirIdentidad(id) {
    if (!state.room || !id) return;
    const existe = state.room.participantes.some(function (p) { return p.id === id; });
    if (!existe) return;
    if (state.identityId === id) return;
    guardarStorage(claveIdentidad(state.roomId), id);
    state.identityId = id;
    state.editingGiftId = null;
    state.friend = { status: 'idle', asignado: null, error: '' };
    render();
  }

  function manejarOlvidarIdentidad() {
    if (!state.roomId) return;
    borrarStorage(claveIdentidad(state.roomId));
    state.identityId = null;
    state.editingGiftId = null;
    state.friend = { status: 'idle', asignado: null, error: '' };
    render();
  }

  /* ============================================================
   * Acciones: regalos
   * ============================================================ */
  async function manejarGuardarRegalo() {
    const yo = participanteActual();
    if (!yo) return;
    const textoEl = document.getElementById('gift-texto');
    const linkEl = document.getElementById('gift-link');
    const notaEl = document.getElementById('gift-nota');
    const errorEl = document.getElementById('gift-error');
    const boton = document.getElementById('btn-guardar-regalo');
    if (!textoEl || !boton || boton.disabled) return;
    ocultarError(errorEl);

    const texto = textoEl.value.replace(/\s+/g, ' ').trim();
    const linkCrudo = linkEl ? linkEl.value.trim() : '';
    const nota = notaEl ? notaEl.value.replace(/\s+/g, ' ').trim() : '';

    if (!texto) {
      mostrarError(errorEl, 'Escribe el nombre del regalo.');
      textoEl.focus();
      return;
    }
    if (texto.length > 80) {
      mostrarError(errorEl, 'El nombre del regalo puede tener máximo 80 caracteres.');
      textoEl.focus();
      return;
    }
    const link = linkCrudo ? normalizarLinkCliente(linkCrudo) : '';
    if (linkCrudo && !link) {
      mostrarError(errorEl, 'El link no es válido. Debe empezar con http:// o https://');
      if (linkEl) linkEl.focus();
      return;
    }
    if (link.length > 300) {
      mostrarError(errorEl, 'El link es demasiado largo (máximo 300 caracteres).');
      if (linkEl) linkEl.focus();
      return;
    }
    if (nota.length > 160) {
      mostrarError(errorEl, 'La nota puede tener máximo 160 caracteres.');
      if (notaEl) notaEl.focus();
      return;
    }

    const estabaEditando = !!state.editingGiftId;
    const regalos = yo.regalos.map(function (g) {
      return { id: g.id, texto: g.texto, link: g.link || '', nota: g.nota || '' };
    });
    if (estabaEditando) {
      let encontrado = false;
      for (let i = 0; i < regalos.length; i++) {
        if (regalos[i].id === state.editingGiftId) {
          regalos[i] = { id: regalos[i].id, texto: texto, link: link, nota: nota };
          encontrado = true;
          break;
        }
      }
      if (!encontrado) regalos.push({ id: uid('g'), texto: texto, link: link, nota: nota });
    } else {
      regalos.push({ id: uid('g'), texto: texto, link: link, nota: nota });
    }

    const textoOriginal = boton.textContent;
    boton.disabled = true;
    boton.textContent = 'Guardando…';
    try {
      const data = await apiPost('guardarRegalos', {
        idSala: state.roomId,
        idParticipante: yo.id,
        regalos: regalos
      });
      yo.regalos = data.regalos;
      yo.actualizado = data.actualizado;
      state.editingGiftId = null;
      render();
      toast(estabaEditando ? 'Regalo actualizado ✅' : 'Regalo agregado ✅');
    } catch (err) {
      mostrarError(errorEl, (err && err.message) || 'No se pudo guardar el regalo. Inténtalo de nuevo.');
      boton.disabled = false;
      boton.textContent = textoOriginal;
    }
  }

  function manejarEditarRegalo(id) {
    const yo = participanteActual();
    if (!yo) return;
    const existe = yo.regalos.some(function (g) { return g.id === id; });
    if (!existe) return;
    state.editingGiftId = id;
    render();
    const input = document.getElementById('gift-texto');
    if (input) {
      input.focus();
      if (input.scrollIntoView) input.scrollIntoView({ block: 'center' });
    }
  }

  async function manejarEliminarRegalo(id) {
    const yo = participanteActual();
    if (!yo) return;
    const regalo = yo.regalos.find(function (g) { return g.id === id; });
    if (!regalo) return;
    const ok = await confirmar({
      titulo: 'Eliminar regalo',
      mensaje: '¿Quitar “' + regalo.texto + '” de tu lista de regalos?',
      textoOk: 'Sí, eliminar',
      textoCancelar: 'Cancelar',
      peligro: true
    });
    if (!ok) return;
    const regalos = yo.regalos.filter(function (g) { return g.id !== id; }).map(function (g) {
      return { id: g.id, texto: g.texto, link: g.link || '', nota: g.nota || '' };
    });
    try {
      const data = await apiPost('guardarRegalos', {
        idSala: state.roomId,
        idParticipante: yo.id,
        regalos: regalos
      });
      yo.regalos = data.regalos;
      yo.actualizado = data.actualizado;
      if (state.editingGiftId === id) state.editingGiftId = null;
      render();
      toast('Regalo eliminado');
    } catch (err) {
      toast((err && err.message) || 'No se pudo eliminar el regalo.', 'error');
    }
  }

  /* ============================================================
   * Acciones: mi amigo secreto
   * ============================================================ */
  async function manejarRevelarAmigo() {
    if (!state.room || !state.identityId) return;
    if (!state.room.sorteoRealizado) return;
    const solicitada = state.identityId;
    state.friend = { status: 'loading', asignado: null, error: '' };
    refrescarZonaAmigo();
    try {
      const data = await apiGet('obtenerMiAmigo', { idSala: state.roomId, idParticipante: solicitada });
      if (state.identityId !== solicitada || !state.room) return;
      if (typeof data.sorteoRealizado === 'string' && data.asignado) {
        state.room.sorteoRealizado = data.sorteoRealizado;
        actualizarResumenSala();
        refrescarZonaOrganizador();
      }
      if (data.asignado) state.friend = { status: 'revelado', asignado: data.asignado, error: '' };
      else state.friend = { status: 'pendiente', asignado: null, error: '' };
    } catch (err) {
      if (state.identityId !== solicitada) return;
      state.friend = { status: 'error', asignado: null, error: (err && err.message) || 'No se pudo obtener tu amigo secreto.' };
    }
    refrescarZonaAmigo();
  }

  function manejarOcultarAmigo() {
    state.friend = { status: 'idle', asignado: null, error: '' };
    refrescarZonaAmigo();
  }

  /* ============================================================
   * Acciones: sorteo y panel del organizador
   * ============================================================ */
  async function manejarSortear() {
    if (!state.adminToken || !state.room || state.sorting) return;
    const yaSorteo = !!state.room.sorteoRealizado;
    let ok;
    if (yaSorteo) {
      ok = await confirmar({
        titulo: 'Volver a sortear',
        mensaje: 'Esto reemplazará las asignaciones actuales. Quien ya haya visto su amigo secreto verá una asignación nueva. ¿Quieres continuar?',
        textoOk: 'Sí, volver a sortear',
        textoCancelar: 'Cancelar'
      });
    } else {
      const n = state.room.participantes.length;
      ok = await confirmar({
        titulo: 'Sortear amigos secretos',
        mensaje: 'Se asignará un amigo secreto a cada uno de los ' + n + ' participantes. Nadie se asigna a sí mismo y todos tendrán exactamente un amigo. ¿Hacer el sorteo ahora?',
        textoOk: '🎲 Sortear',
        textoCancelar: 'Todavía no'
      });
    }
    if (!ok) return;

    state.sorting = true;
    refrescarZonaOrganizador();
    try {
      const data = await apiPost('sortear', {
        idSala: state.roomId,
        tokenAdmin: state.adminToken,
        resortear: yaSorteo
      });
      state.room.sorteoRealizado = data.sorteoRealizado;
      state.friend = { status: 'idle', asignado: null, error: '' };
      state.sorting = false;
      render();
      toast(yaSorteo ? 'Sorteo actualizado 🎉' : '¡Sorteo realizado! 🎉');
    } catch (err) {
      state.sorting = false;
      refrescarZonaOrganizador();
      toast((err && err.message) || 'No se pudo hacer el sorteo. Inténtalo de nuevo.', 'error');
    }
  }

  async function abrirModalAsignaciones() {
    if (!state.adminToken) return;
    const modal = abrirModal({
      titulo: '👁️ Asignaciones del sorteo',
      ancho: 'normal',
      cuerpo: '<div class="gifts-loading"><div class="spinner spinner-sm"></div><p>Cargando asignaciones…</p></div>'
    });
    const body = modal.el.querySelector('.modal-body');
    try {
      const data = await apiGet('verSorteo', { idSala: state.roomId, tokenAdmin: state.adminToken });
      if (modal.cerrado) return;
      if (!data.asignaciones || !data.asignaciones.length) {
        body.innerHTML = '<p class="muted">Todavía no se ha hecho el sorteo.</p>';
        return;
      }
      let lista = '';
      for (let i = 0; i < data.asignaciones.length; i++) {
        const a = data.asignaciones[i];
        lista +=
          '<li>' +
            '<span class="assign-giver">' + escapeHtml(a.nombre) + '</span>' +
            '<span class="assign-arrow">→</span>' +
            '<span class="assign-receiver">' + escapeHtml(a.asignado.nombre) + '</span>' +
          '</li>';
      }
      body.innerHTML =
        '<p class="aviso-privado">🤫 Esta lista es solo para el organizador. No compartas tu pantalla ni este link.</p>' +
        '<ul class="assign-list">' + lista + '</ul>' +
        '<p class="hint">Así quedó: <strong>quien regala</strong> → <strong>a quién le regala</strong>.</p>' +
        '<div class="modal-actions"><button type="button" class="btn btn-primary" data-cerrar-asignaciones>Entendido</button></div>';
      const btn = body.querySelector('[data-cerrar-asignaciones]');
      if (btn) btn.addEventListener('click', function () { modal.cerrar(); });
    } catch (err) {
      if (modal.cerrado) return;
      body.innerHTML = '<p class="inline-error">' + escapeHtml((err && err.message) || 'No se pudieron cargar las asignaciones.') + '</p>';
    }
  }

  /* ============================================================
   * Modal: editar sala (nombre y participantes)
   * ============================================================ */
  function abrirModalEdicionSala() {
    if (!state.adminToken || !state.room) return;
    const sala = state.room;
    const teniaSorteo = !!sala.sorteoRealizado;

    const cuerpo =
      '<form id="form-editar-sala" novalidate>' +
        '<label class="field">' +
          '<span>Nombre de la sala</span>' +
          '<input type="text" id="edit-nombre-sala" class="input" maxlength="60" autocomplete="off" value="' + escapeAttr(sala.nombreSala) + '">' +
        '</label>' +
        '<div class="field">' +
          '<span>Participantes</span>' +
          '<div id="participantes-edit" class="participant-list"></div>' +
          '<button type="button" class="btn btn-ghost btn-sm add-part" id="btn-add-participante-edit">＋ Agregar participante</button>' +
        '</div>' +
        (teniaSorteo
          ? '<p class="hint warn">⚠️ Esta sala ya tiene un sorteo. Si agregas, quitas o cambias el nombre de un participante, el sorteo se anulará y tendrás que volver a sortear. Los regalos ya anotados se conservan.</p>'
          : '') +
        '<p class="form-error" id="edit-error" hidden></p>' +
        '<div class="modal-actions">' +
          '<button type="button" class="btn btn-ghost" data-cancelar-edicion>Cancelar</button>' +
          '<button type="submit" class="btn btn-primary" id="btn-guardar-sala">Guardar cambios</button>' +
        '</div>' +
      '</form>';

    const modal = abrirModal({ titulo: '✏️ Editar sala', cuerpo: cuerpo, ancho: 'normal' });
    const cont = modal.el.querySelector('#participantes-edit');
    const errorEl = modal.el.querySelector('#edit-error');
    const form = modal.el.querySelector('#form-editar-sala');

    sala.participantes.forEach(function (p) { cont.appendChild(crearFilaParticipante(p.nombre, p.id)); });
    actualizarBotonesQuitar(cont);

    const btnAdd = modal.el.querySelector('#btn-add-participante-edit');
    btnAdd.addEventListener('click', function () {
      const fila = crearFilaParticipante('', '');
      cont.appendChild(fila);
      actualizarBotonesQuitar(cont);
      fila.querySelector('input').focus();
    });

    const btnCancelar = modal.el.querySelector('[data-cancelar-edicion]');
    btnCancelar.addEventListener('click', function () { modal.cerrar(); });

    cont.addEventListener('click', function (e) {
      const t = e.target instanceof Element ? e.target : null;
      if (!t || !t.closest('.remove-participante')) return;
      const filas = cont.querySelectorAll('.participant-row');
      if (filas.length <= MIN_PARTICIPANTES) return;
      const fila = t.closest('.participant-row');
      if (fila) fila.remove();
      actualizarBotonesQuitar(cont);
    });

    cont.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      const input = e.target instanceof Element ? e.target.closest('.participante-nombre') : null;
      if (!input) return;
      e.preventDefault();
      const filas = Array.from(cont.querySelectorAll('.participant-row'));
      const idx = filas.indexOf(input.closest('.participant-row'));
      if (idx < filas.length - 1) {
        filas[idx + 1].querySelector('input').focus();
      } else if (input.value.trim() !== '') {
        const fila = crearFilaParticipante('', '');
        cont.appendChild(fila);
        actualizarBotonesQuitar(cont);
        fila.querySelector('input').focus();
      }
    });

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      const btn = modal.el.querySelector('#btn-guardar-sala');
      if (btn.disabled) return;
      ocultarError(errorEl);

      const nombreSala = modal.el.querySelector('#edit-nombre-sala').value.trim() || 'Amigo Secreto';
      const filas = Array.from(cont.querySelectorAll('.participant-row'));
      const participantes = filas.map(function (f) {
        return { id: f.dataset.id || '', nombre: f.querySelector('input').value.trim() };
      }).filter(function (p) { return p.nombre !== ''; });

      const problema = validarParticipantesCliente(participantes.map(function (p) { return p.nombre; }));
      if (problema) {
        mostrarError(errorEl, problema);
        return;
      }

      const original = sala.participantes.map(function (p) { return { id: p.id, nombre: p.nombre }; });
      const cambioParticipantes = JSON.stringify(original) !== JSON.stringify(participantes);

      if (cambioParticipantes && teniaSorteo) {
        const ok = await confirmar({
          titulo: 'Anular el sorteo actual',
          mensaje: 'Si cambias los participantes, el sorteo actual se anulará y las asignaciones que ya se hubieran visto dejarán de ser válidas. Después tendrás que volver a sortear. ¿Quieres continuar?',
          textoOk: 'Sí, guardar y anular sorteo',
          textoCancelar: 'Cancelar',
          peligro: true
        });
        if (!ok) return;
      }

      btn.disabled = true;
      btn.textContent = 'Guardando…';
      try {
        const data = await apiPost('editarSala', {
          idSala: state.roomId,
          tokenAdmin: state.adminToken,
          nombreSala: nombreSala,
          participantes: participantes,
          anularSorteo: teniaSorteo
        });
        modal.cerrar();
        aplicarSala(data);
        render();
        toast(cambioParticipantes && teniaSorteo
          ? 'Sala actualizada. El sorteo fue anulado; vuelve a sortear.'
          : 'Sala actualizada ✅');
      } catch (err) {
        mostrarError(errorEl, (err && err.message) || 'No se pudo guardar. Inténtalo de nuevo.');
        btn.disabled = false;
        btn.textContent = 'Guardar cambios';
      }
    });
  }

  /* ============================================================
   * Modal: ingresar clave de organizador (recuperar panel)
   * ============================================================ */
  function abrirModalIngresarAdmin() {
    const cuerpo =
      '<p class="muted">Si creaste esta sala en otro dispositivo o borraste los datos del navegador, pega aquí tu clave de organizador. La encuentras en tu hoja de cálculo, pestaña <strong>salas</strong>, columna <strong>tokenAdmin</strong> (columna D).</p>' +
      '<label class="field">' +
        '<span>Clave de organizador</span>' +
        '<input type="text" id="input-token-admin" class="input" autocomplete="off" spellcheck="false" placeholder="Pega la clave aquí">' +
      '</label>' +
      '<p class="form-error" id="admin-error" hidden></p>' +
      '<div class="modal-actions">' +
        '<button type="button" class="btn btn-ghost" data-cancelar-admin>Cancelar</button>' +
        '<button type="button" class="btn btn-primary" id="btn-guardar-admin">Activar panel</button>' +
      '</div>';

    const modal = abrirModal({ titulo: '🔑 Soy el organizador', cuerpo: cuerpo, ancho: 'pequeno' });
    const errorEl = modal.el.querySelector('#admin-error');
    const input = modal.el.querySelector('#input-token-admin');
    const btnPedir = modal.el.querySelector('#btn-guardar-admin');
    const btnCerrar = modal.el.querySelector('[data-cancelar-admin]');

    btnCerrar.addEventListener('click', function () { modal.cerrar(); });

    async function activar() {
      if (btnPedir.disabled) return;
      ocultarError(errorEl);
      const token = input.value.trim();
      if (token.length < 16) {
        mostrarError(errorEl, 'La clave no parece válida. Copia la columna tokenAdmin completa.');
        input.focus();
        return;
      }
      btnPedir.disabled = true;
      btnPedir.textContent = 'Comprobando…';
      try {
        await apiGet('verSorteo', { idSala: state.roomId, tokenAdmin: token });
        guardarStorage(claveAdmin(state.roomId), token);
        state.adminToken = token;
        state.sorting = false;
        state.friend = { status: 'idle', asignado: null, error: '' };
        modal.cerrar();
        render();
        toast('Panel de organizador activado ✅');
      } catch (err) {
        if (err && err.codigo === 'NO_AUTORIZADO') {
          mostrarError(errorEl, 'La clave no es correcta para esta sala. Revisa que sea la columna tokenAdmin de la fila de esta sala.');
        } else {
          mostrarError(errorEl, (err && err.message) || 'No se pudo comprobar la clave. Inténtalo de nuevo.');
        }
        btnPedir.disabled = false;
        btnPedir.textContent = 'Activar panel';
      }
    }

    btnPedir.addEventListener('click', activar);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); activar(); }
    });
  }

  /* ============================================================
   * Modal: regalos de todos (con refresco automático)
   * ============================================================ */
  function renderGiftsModalContenido() {
    const gm = state.giftsModal;
    if (!gm.el) return;
    const body = gm.el.querySelector('.modal-body');
    if (!body) return;

    if (gm.loading && !gm.room) {
      body.innerHTML = '<div class="gifts-loading"><div class="spinner"></div><p>Cargando regalos…</p></div>';
      return;
    }
    if (!gm.room) {
      body.innerHTML =
        '<div class="gifts-loading">' +
          '<p class="inline-error">' + escapeHtml(gm.error || 'No se pudieron cargar los regalos.') + '</p>' +
          '<button type="button" class="btn btn-secondary" data-regalos-reintentar>Reintentar</button>' +
        '</div>';
      return;
    }

    const sala = gm.room;
    const firma = JSON.stringify(sala.participantes.map(function (p) { return [p.id, p.nombre, p.regalos]; }));
    const estadoTexto = gm.actualizando ? 'Actualizando…' : (gm.lastUpdate ? 'Actualizado ' + formatearHora(gm.lastUpdate) : '');

    // Si los datos no cambiaron, solo actualizamos la barra de estado (sin parpadeos).
    if (firma === gm.ultimaFirma && body.querySelector('#regalos-lista')) {
      const estado = body.querySelector('[data-regalos-estado]');
      if (estado) estado.textContent = estadoTexto;
      const btn = body.querySelector('[data-regalos-refrescar]');
      if (btn) btn.disabled = !!gm.actualizando;
      const barra = body.querySelector('[data-regalos-error]');
      if (barra) {
        barra.textContent = gm.error || '';
        barra.hidden = !gm.error;
      }
      return;
    }

    const listaPrevia = body.querySelector('#regalos-lista');
    const scrollPrevio = listaPrevia ? listaPrevia.scrollTop : 0;
    const yo = state.identityId;
    let listaHtml = '';

    for (let i = 0; i < sala.participantes.length; i++) {
      const p = sala.participantes[i];
      const esYo = p.id === yo;
      const esFoco = gm.focusId === p.id;
      const n = p.regalos.length;
      let regalosHtml = '';
      if (n) {
        regalosHtml = '<ul class="public-gift-list">';
        for (let j = 0; j < p.regalos.length; j++) {
          const g = p.regalos[j];
          const linkOk = g.link && /^https?:\/\//i.test(g.link);
          regalosHtml +=
            '<li class="public-gift">' +
              '<span class="public-gift-text">' + escapeHtml(g.texto) + '</span>' +
              (linkOk ? '<a class="gift-link" href="' + escapeAttr(g.link) + '" target="_blank" rel="noopener noreferrer">🔗 Ver regalo</a>' : '') +
              (g.nota ? '<span class="public-gift-note">' + escapeHtml(g.nota) + '</span>' : '') +
            '</li>';
        }
        regalosHtml += '</ul>';
      } else {
        regalosHtml = '<p class="empty-note">Aún no ha agregado regalos.</p>';
      }
      listaHtml +=
        '<article class="gift-person' + (esFoco ? ' is-focus' : '') + '" data-persona-id="' + escapeAttr(p.id) + '">' +
          '<header class="gift-person-head">' +
            '<h3>' + escapeHtml(p.nombre) + (esYo ? ' <span class="tag tag-yo">Tú</span>' : '') + '</h3>' +
            '<span class="muted">' + n + (n === 1 ? ' regalo' : ' regalos') + '</span>' +
          '</header>' +
          regalosHtml +
        '</article>';
    }

    body.innerHTML =
      '<div class="gifts-toolbar">' +
        '<div class="gifts-toolbar-info">' +
          '<strong>' + escapeHtml(sala.nombreSala) + '</strong>' +
          '<span class="muted"> · <span data-regalos-estado>' + escapeHtml(estadoTexto) + '</span></span>' +
        '</div>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-regalos-refrescar' + (gm.actualizando ? ' disabled' : '') + '>↻ Actualizar</button>' +
      '</div>' +
      '<p class="inline-error gifts-error-bar" data-regalos-error' + (gm.error ? '' : ' hidden') + '>' + escapeHtml(gm.error || '') + '</p>' +
      '<div class="gifts-list" id="regalos-lista">' + listaHtml + '</div>';

    const nuevaLista = body.querySelector('#regalos-lista');
    if (nuevaLista) nuevaLista.scrollTop = scrollPrevio;
    gm.ultimaFirma = firma;
  }

  async function abrirRegalosModal(focusId) {
    const gm = state.giftsModal;
    if (gm.open) return;
    gm.open = true;
    gm.loading = true;
    gm.actualizando = false;
    gm.room = null;
    gm.error = '';
    gm.lastUpdate = null;
    gm.focusId = focusId || null;
    gm.ultimaFirma = '';

    const modal = abrirModal({
      titulo: '🎁 Regalos de todos',
      ancho: 'grande',
      clase: 'modal--gifts',
      cuerpo: '<div class="gifts-loading"><div class="spinner"></div><p>Cargando regalos…</p></div>',
      onCerrar: function () {
        gm.open = false;
        gm.el = null;
        gm.room = null;
        gm.loading = false;
        gm.actualizando = false;
        gm.ultimaFirma = '';
        gm.focusId = null;
        if (gm.timer) {
          clearInterval(gm.timer);
          gm.timer = null;
        }
      }
    });
    gm.el = modal.el;
    const idSala = state.roomId;

    async function cargar(esInicial) {
      if (!gm.open || !gm.el) return;
      gm.actualizando = true;
      if (!gm.room) gm.loading = true;
      renderGiftsModalContenido();
      try {
        const sala = await apiGet('obtenerSala', { idSala: idSala });
        if (!gm.open || !gm.el) return;
        gm.room = sala;
        gm.error = '';
        gm.lastUpdate = new Date();
        gm.loading = false;
        gm.actualizando = false;
        if (state.room && state.roomId === idSala) {
          state.room.sorteoRealizado = sala.sorteoRealizado;
        }
        renderGiftsModalContenido();
        if (esInicial && gm.focusId) {
          const objetivo = Array.from(gm.el.querySelectorAll('.gift-person')).find(function (el) {
            return el.dataset.personaId === gm.focusId;
          });
          if (objetivo && objetivo.scrollIntoView) objetivo.scrollIntoView({ block: 'start' });
        }
      } catch (err) {
        if (!gm.open || !gm.el) return;
        gm.loading = false;
        gm.actualizando = false;
        gm.error = (err && err.message) || 'No se pudieron cargar los regalos.';
        renderGiftsModalContenido();
      }
    }

    gm.el.addEventListener('click', function (e) {
      const t = e.target instanceof Element ? e.target : null;
      if (!t) return;
      if (t.closest('[data-regalos-refrescar]')) {
        if (!gm.actualizando) cargar(false);
      } else if (t.closest('[data-regalos-reintentar]')) {
        gm.error = '';
        gm.loading = true;
        renderGiftsModalContenido();
        cargar(true);
      }
    });

    gm.timer = setInterval(function () {
      if (gm.open && !document.hidden) cargar(false);
    }, INTERVALO_REGALOS);

    cargar(true);
  }

  /* ============================================================
   * Enrutador de acciones
   * ============================================================ */
  async function ejecutarAccion(accion, boton) {
    switch (accion) {
      case 'ir-inicio':
        if (location.search) navegarA(location.pathname);
        else window.scrollTo(0, 0);
        break;

      case 'add-participante-home': {
        const cont = document.getElementById('participantes-home');
        if (!cont) break;
        const fila = crearFilaParticipante('', '');
        cont.appendChild(fila);
        actualizarBotonesQuitar(cont);
        fila.querySelector('input').focus();
        break;
      }

      case 'reintentar-carga':
        if (!state.roomId) break;
        state.loading = true;
        state.pageError = null;
        render();
        cargarSalaActual();
        break;

      case 'copiar-link': {
        const url = state.room ? urlCompletaSala(state.room.idSala) : '';
        if (!url) break;
        const ok = await copiarAlPortapapeles(url);
        if (ok) {
          toast('Link copiado ✅');
        } else {
          const input = document.getElementById('link-sala');
          if (input) {
            input.focus();
            input.select();
            try { input.setSelectionRange(0, input.value.length); } catch (err) { /* nada */ }
          }
          toast('No se pudo copiar automáticamente. Copia el link seleccionado.', 'error');
        }
        break;
      }

      case 'elegir-identidad':
        manejarElegirIdentidad(boton.dataset.id || '');
        break;

      case 'olvidar-identidad':
        manejarOlvidarIdentidad();
        break;

      case 'editar-regalo':
        manejarEditarRegalo(boton.dataset.id || '');
        break;

      case 'eliminar-regalo':
        await manejarEliminarRegalo(boton.dataset.id || '');
        break;

      case 'cancelar-edicion-regalo':
        state.editingGiftId = null;
        render();
        break;

      case 'revelar-amigo':
        await manejarRevelarAmigo();
        break;

      case 'ocultar-amigo':
        manejarOcultarAmigo();
        break;

      case 'refrescar-sala':
        await refrescarSalaCompleta();
        break;

      case 'sortear':
        await manejarSortear();
        break;

      case 'ver-asignaciones':
        await abrirModalAsignaciones();
        break;

      case 'editar-sala':
        abrirModalEdicionSala();
        break;

      case 'ingresar-admin':
        abrirModalIngresarAdmin();
        break;

      case 'ver-regalos':
        abrirRegalosModal(null);
        break;

      case 'ver-regalos-de':
        abrirRegalosModal(boton.dataset.id || null);
        break;

      default:
        break;
    }
  }

  async function manejarClickApp(e) {
    if (!(e.target instanceof Element)) return;

    // Quitar participante en el formulario de creación (solo dentro de #app).
    const quitar = e.target.closest('#participantes-home .remove-participante');
    if (quitar) {
      const cont = document.getElementById('participantes-home');
      if (!cont) return;
      if (cont.querySelectorAll('.participant-row').length <= MIN_PARTICIPANTES) return;
      const fila = quitar.closest('.participant-row');
      if (fila) fila.remove();
      actualizarBotonesQuitar(cont);
      return;
    }

    const boton = e.target.closest('[data-action]');
    if (!boton) return;
    if (boton.tagName === 'A') e.preventDefault();
    try {
      await ejecutarAccion(boton.dataset.action, boton);
    } catch (err) {
      toast((err && err.message) || 'Ocurrió un error inesperado.', 'error');
    }
  }

  function manejarSubmitApp(e) {
    const form = e.target;
    if (!form || !form.id) return;
    if (form.id === 'form-crear') {
      e.preventDefault();
      manejarCrearSala();
    } else if (form.id === 'form-codigo') {
      e.preventDefault();
      manejarEntrarCodigo();
    } else if (form.id === 'form-regalo') {
      e.preventDefault();
      manejarGuardarRegalo();
    }
  }

  function manejarKeydownGlobal(e) {
    if (e.key === 'Escape' && modales.length) {
      e.preventDefault();
      modales[modales.length - 1].cerrar();
      return;
    }
    if (e.key !== 'Enter') return;
    const input = e.target instanceof Element ? e.target.closest('#participantes-home .participante-nombre') : null;
    if (!input) return;
    const cont = document.getElementById('participantes-home');
    if (!cont) return;
    e.preventDefault();
    const filas = Array.from(cont.querySelectorAll('.participant-row'));
    const idx = filas.indexOf(input.closest('.participant-row'));
    if (idx >= 0 && idx < filas.length - 1) {
      filas[idx + 1].querySelector('input').focus();
    } else if (input.value.trim() !== '') {
      const fila = crearFilaParticipante('', '');
      cont.appendChild(fila);
      actualizarBotonesQuitar(cont);
      fila.querySelector('input').focus();
    }
  }

  /* ============================================================
   * Arranque y navegación
   * ============================================================ */
  function iniciarRuta() {
    cerrarTodosLosModales();
    detenerPollSala();

    const params = new URLSearchParams(location.search);
    const sala = (params.get('sala') || '').trim();

    state.room = null;
    state.roomId = null;
    state.identityId = null;
    state.adminToken = null;
    state.loading = false;
    state.pageError = null;
    state.editingGiftId = null;
    state.sorting = false;
    state.friend = { status: 'idle', asignado: null, error: '' };

    if (!esConfiguracionValida() || !sala) {
      render();
      window.scrollTo(0, 0);
      return;
    }

    state.roomId = sala;
    state.loading = true;
    render();
    window.scrollTo(0, 0);
    cargarSalaActual();
  }

  function init() {
    app = document.getElementById('app');
    if (!app) return;
    app.addEventListener('click', manejarClickApp);
    app.addEventListener('submit', manejarSubmitApp);
    document.addEventListener('keydown', manejarKeydownGlobal);
    window.addEventListener('popstate', iniciarRuta);
    iniciarRuta();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

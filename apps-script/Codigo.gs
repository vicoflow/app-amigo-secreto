/**
 * Amigo Secreto · Mini API sobre Google Sheets (Google Apps Script)
 * -----------------------------------------------------------------
 * Este script se pega en la hoja de cálculo (Extensiones > Apps Script)
 * y se implementa como "Aplicación web" para que el sitio de GitHub Pages
 * pueda leer y escribir en las hojas:
 *
 *   - salas:         idSala | nombreSala | creada | tokenAdmin | sorteoRealizado
 *   - participantes: idSala | idParticipante | nombre | regalos | actualizado
 *   - sorteo:        idSala | idParticipante | idAsignado | fecha
 *
 * Reglas duras del sorteo (se validan en el servidor antes de guardar):
 *   1. Nadie puede ser su propio amigo secreto.
 *   2. Todos tienen exactamente un amigo secreto (cada quien da una vez).
 *   3. Todos reciben de exactamente una persona (sin repetidos).
 *
 * Privacidad: la asignación completa NUNCA se envía a los participantes.
 * Cada quien solo puede pedir "obtenerMiAmigo" para su propio id.
 * La única acción que devuelve todo el sorteo es "verSorteo", y exige
 * el tokenAdmin que solo tiene quien creó la sala.
 */

const CONFIG = {
  // Déjalo vacío si el script está vinculado a la hoja (Extensiones > Apps Script).
  // Si usas un script independiente, pega aquí el ID de tu hoja de cálculo.
  SPREADSHEET_ID: '',

  HOJA_SALAS: 'salas',
  HOJA_PARTICIPANTES: 'participantes',
  HOJA_SORTEO: 'sorteo',

  MIN_PARTICIPANTES: 2,
  MAX_PARTICIPANTES: 60,
  MAX_REGALOS: 30,
  MAX_NOMBRE_SALA: 60,
  MAX_NOMBRE_PERSONA: 40,
  MAX_TEXTO_REGALO: 80,
  MAX_URL: 300,
  MAX_NOTA: 160,
  LONGITUD_ID_SALA: 10,
  // Sin caracteres que se confunden a simple vista (0/O, 1/l/I).
  ALFABETO_ID: 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
};

const CABECERAS = {
  salas: ['idSala', 'nombreSala', 'creada', 'tokenAdmin', 'sorteoRealizado'],
  participantes: ['idSala', 'idParticipante', 'nombre', 'regalos', 'actualizado'],
  sorteo: ['idSala', 'idParticipante', 'idAsignado', 'fecha']
};

const COL = {
  salas: { idSala: 1, nombreSala: 2, creada: 3, tokenAdmin: 4, sorteoRealizado: 5 },
  participantes: { idSala: 1, idParticipante: 2, nombre: 3, regalos: 4, actualizado: 5 }
};

// Columnas que se guardan como texto plano (formato "@"): evita que Google Sheets
// interprete como fórmula un nombre o regalo que empiece por "=" o similar.
const COLUMNAS_TEXTO = {
  salas: [1, 2, 4],
  participantes: [1, 2, 3, 4],
  sorteo: [1, 2, 3]
};

/* =====================================================================
 * Punto de entrada para ejecutar manualmente una vez desde el editor
 * (crea las hojas y pide los permisos de Google).
 * ===================================================================== */
function inicializar() {
  getHoja_(CONFIG.HOJA_SALAS);
  getHoja_(CONFIG.HOJA_PARTICIPANTES);
  getHoja_(CONFIG.HOJA_SORTEO);
  return 'Hojas listas: ' + CONFIG.HOJA_SALAS + ', ' + CONFIG.HOJA_PARTICIPANTES + ', ' + CONFIG.HOJA_SORTEO;
}

/* =====================================================================
 * Manejo de errores de negocio
 * ===================================================================== */
function ErrorApi_(codigo, mensaje) {
  this.codigo = codigo;
  this.mensaje = mensaje;
}

function fallo_(codigo, mensaje) {
  throw new ErrorApi_(codigo, mensaje);
}

/* =====================================================================
 * Acceso a la hoja de cálculo
 * ===================================================================== */
function getSpreadsheet_() {
  if (CONFIG.SPREADSHEET_ID) {
    return SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    fallo_('CONFIGURACION', 'No se encontró la hoja de cálculo. Vincula el script a la hoja (Extensiones > Apps Script).');
  }
  return ss;
}

function getHoja_(nombre) {
  const ss = getSpreadsheet_();
  let hoja = ss.getSheetByName(nombre);
  if (!hoja) {
    hoja = ss.insertSheet(nombre);
  }
  const cabeceras = CABECERAS[nombre];
  if (cabeceras && hoja.getLastRow() === 0) {
    hoja.getRange(1, 1, 1, cabeceras.length).setValues([cabeceras]);
    aplicarFormatoTexto_(hoja, nombre);
  }
  return hoja;
}

function aplicarFormatoTexto_(hoja, nombre) {
  const columnas = COLUMNAS_TEXTO[nombre];
  if (!columnas) return;
  const maxFilas = hoja.getMaxRows();
  for (let i = 0; i < columnas.length; i++) {
    hoja.getRange(1, columnas[i], maxFilas, 1).setNumberFormat('@');
  }
}

/**
 * Devuelve las filas de una hoja como objetos { cabecera: valor, _fila: nºFila }.
 * _fila es la fila real en la hoja (1-based) para poder actualizar o borrar.
 */
function leerFilas_(nombre) {
  const hoja = getHoja_(nombre);
  const valores = hoja.getDataRange().getValues();
  if (valores.length < 2) return [];
  const cabeceras = valores[0];
  const filas = [];
  for (let r = 1; r < valores.length; r++) {
    const fila = valores[r];
    let vacia = true;
    for (let c = 0; c < fila.length; c++) {
      if (fila[c] !== '' && fila[c] !== null && fila[c] !== undefined) {
        vacia = false;
        break;
      }
    }
    if (vacia) continue;
    const obj = { _fila: r + 1 };
    for (let c = 0; c < cabeceras.length; c++) {
      obj[String(cabeceras[c])] = fila[c];
    }
    filas.push(obj);
  }
  return filas;
}

function agregarFilas_(nombreHoja, filas) {
  if (!filas || !filas.length) return;
  const hoja = getHoja_(nombreHoja);
  const inicio = hoja.getLastRow() + 1;
  hoja.getRange(inicio, 1, filas.length, filas[0].length).setValues(filas);
}

/**
 * Ejecuta una función con bloqueo exclusivo para evitar sorteos o
 * ediciones simultáneas.
 */
function conBloqueo_(fn) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (err) {
    fallo_('OCUPADO', 'El servidor está ocupado en este momento. Inténtalo de nuevo en unos segundos.');
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/* =====================================================================
 * Utilidades de datos
 * ===================================================================== */
function aISO_(valor) {
  if (!valor) return '';
  if (valor instanceof Date) {
    return isNaN(valor.getTime()) ? '' : valor.toISOString();
  }
  const s = String(valor).trim();
  if (!s) return '';
  const d = new Date(s);
  return isNaN(d.getTime()) ? s : d.toISOString();
}

function limpiarEspacios_(valor) {
  return String(valor === null || valor === undefined ? '' : valor).replace(/\s+/g, ' ').trim();
}

function aleatorio_(longitud) {
  let out = '';
  const alfabeto = CONFIG.ALFABETO_ID;
  for (let i = 0; i < longitud; i++) {
    out += alfabeto.charAt(Math.floor(Math.random() * alfabeto.length));
  }
  return out;
}

function generarIdSala_(existentes) {
  for (let intento = 0; intento < 25; intento++) {
    const id = aleatorio_(CONFIG.LONGITUD_ID_SALA);
    if (!existentes[id]) return id;
  }
  fallo_('ERROR_INTERNO', 'No se pudo generar un código de sala único. Inténtalo de nuevo.');
  return '';
}

function generarIdParticipante_() {
  return 'p' + aleatorio_(9);
}

function generarIdRegalo_() {
  return 'g' + aleatorio_(9);
}

function generarTokenAdmin_() {
  return Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
}

function normalizarIdSala_(valor) {
  const id = String(valor === null || valor === undefined ? '' : valor).trim();
  if (!/^[A-Za-z0-9]{4,24}$/.test(id)) {
    fallo_('SALA_NO_ENCONTRADA', 'El código de sala no es válido. Revisa que el link esté completo.');
  }
  return id;
}

function normalizarNombreSala_(valor) {
  const s = limpiarEspacios_(valor);
  if (!s) return 'Amigo Secreto';
  if (s.length > CONFIG.MAX_NOMBRE_SALA) {
    fallo_('VALIDACION', 'El nombre de la sala no puede superar los ' + CONFIG.MAX_NOMBRE_SALA + ' caracteres.');
  }
  return s;
}

function validarNombresParticipantes_(valores) {
  if (!Array.isArray(valores)) {
    fallo_('VALIDACION', 'La lista de participantes no es válida.');
  }
  const nombres = [];
  for (let i = 0; i < valores.length; i++) {
    const n = limpiarEspacios_(valores[i]);
    if (!n) continue;
    if (n.length > CONFIG.MAX_NOMBRE_PERSONA) {
      fallo_('VALIDACION', 'Cada nombre puede tener como máximo ' + CONFIG.MAX_NOMBRE_PERSONA + ' caracteres.');
    }
    nombres.push(n);
  }
  if (nombres.length < CONFIG.MIN_PARTICIPANTES) {
    fallo_('VALIDACION', 'Agrega al menos ' + CONFIG.MIN_PARTICIPANTES + ' participantes.');
  }
  if (nombres.length > CONFIG.MAX_PARTICIPANTES) {
    fallo_('VALIDACION', 'El máximo es ' + CONFIG.MAX_PARTICIPANTES + ' participantes.');
  }
  const vistos = Object.create(null);
  for (let i = 0; i < nombres.length; i++) {
    const clave = nombres[i].toLocaleLowerCase('es');
    if (vistos[clave]) {
      fallo_('VALIDACION', 'El nombre "' + nombres[i] + '" está repetido. Cada participante debe tener un nombre distinto.');
    }
    vistos[clave] = true;
  }
  return nombres;
}

function normalizarLink_(valor) {
  let s = String(valor === null || valor === undefined ? '' : valor).trim();
  if (!s) return '';
  if (s.length > CONFIG.MAX_URL) {
    fallo_('VALIDACION', 'El link es demasiado largo (máximo ' + CONFIG.MAX_URL + ' caracteres).');
  }
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  const partes = s.match(/^https?:\/\/([^\/?#\s]+)([\/?#][^\s<>"']*)?$/i);
  if (!partes || partes[1].indexOf('.') === -1) {
    fallo_('VALIDACION', 'Uno de los links no es válido. Debe empezar con http:// o https://');
  }
  return s;
}

function normalizarRegalos_(lista) {
  if (!Array.isArray(lista)) {
    fallo_('VALIDACION', 'La lista de regalos no es válida.');
  }
  if (lista.length > CONFIG.MAX_REGALOS) {
    fallo_('VALIDACION', 'Puedes agregar como máximo ' + CONFIG.MAX_REGALOS + ' regalos por persona.');
  }
  const usados = Object.create(null);
  const regalos = [];
  for (let i = 0; i < lista.length; i++) {
    const item = lista[i] || {};
    const texto = limpiarEspacios_(item.texto);
    if (!texto) {
      fallo_('VALIDACION', 'Cada regalo necesita un nombre.');
    }
    if (texto.length > CONFIG.MAX_TEXTO_REGALO) {
      fallo_('VALIDACION', 'El nombre de un regalo no puede superar los ' + CONFIG.MAX_TEXTO_REGALO + ' caracteres.');
    }
    const link = normalizarLink_(item.link);
    const nota = limpiarEspacios_(item.nota);
    if (nota.length > CONFIG.MAX_NOTA) {
      fallo_('VALIDACION', 'La nota de un regalo no puede superar los ' + CONFIG.MAX_NOTA + ' caracteres.');
    }
    let id = String(item.id === null || item.id === undefined ? '' : item.id).trim();
    if (!/^[A-Za-z0-9_-]{1,24}$/.test(id) || usados[id]) {
      id = generarIdRegalo_();
    }
    while (usados[id]) id = generarIdRegalo_();
    usados[id] = true;
    regalos.push({ id: id, texto: texto, link: link, nota: nota });
  }
  return regalos;
}

function parsearRegalos_(valor) {
  if (Array.isArray(valor)) return valor;
  const s = String(valor === null || valor === undefined ? '' : valor).trim();
  if (!s) return [];
  try {
    const parsed = JSON.parse(s);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

function buscarSala_(idSala) {
  const salas = leerFilas_(CONFIG.HOJA_SALAS);
  for (let i = 0; i < salas.length; i++) {
    if (String(salas[i].idSala) === idSala) return salas[i];
  }
  fallo_('SALA_NO_ENCONTRADA', 'No encontramos esta sala. Revisa que el link esté completo o pide un nuevo link al organizador.');
  return null;
}

function verificarAdmin_(sala, token) {
  if (!token || String(token) !== String(sala.tokenAdmin)) {
    fallo_('NO_AUTORIZADO', 'No tienes permisos de organizador en esta sala.');
  }
}

function participantesDeSala_(idSala) {
  const todos = leerFilas_(CONFIG.HOJA_PARTICIPANTES);
  const participantes = [];
  for (let i = 0; i < todos.length; i++) {
    if (String(todos[i].idSala) === idSala) participantes.push(todos[i]);
  }
  return participantes;
}

function sorteoDeSala_(idSala) {
  const todos = leerFilas_(CONFIG.HOJA_SORTEO);
  const filas = [];
  for (let i = 0; i < todos.length; i++) {
    if (String(todos[i].idSala) === idSala) filas.push(todos[i]);
  }
  return filas;
}

/**
 * Datos públicos de una sala: nombre, participantes y sus regalos.
 * NO incluye tokenAdmin ni asignaciones del sorteo.
 */
function datosSalaPublica_(sala) {
  const idSala = String(sala.idSala);
  const filas = participantesDeSala_(idSala);
  const participantes = [];
  for (let i = 0; i < filas.length; i++) {
    const f = filas[i];
    participantes.push({
      id: String(f.idParticipante),
      nombre: String(f.nombre),
      regalos: parsearRegalos_(f.regalos),
      actualizado: aISO_(f.actualizado)
    });
  }
  return {
    idSala: idSala,
    nombreSala: String(sala.nombreSala || 'Amigo Secreto'),
    creada: aISO_(sala.creada),
    sorteoRealizado: aISO_(sala.sorteoRealizado),
    participantes: participantes
  };
}

/* =====================================================================
 * Algoritmo del sorteo
 * ===================================================================== */

/**
 * Algoritmo de Sattolo: produce una permutación que forma un único ciclo.
 * Para n >= 2, la asignación i -> permutacion[i] nunca deja a nadie
 * consigo mismo y cada persona da y recibe exactamente una vez.
 */
function sattolo_(n) {
  const a = [];
  for (let i = 0; i < n; i++) a.push(i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * i); // entre 0 y (i - 1), nunca i
    const tmp = a[i];
    a[i] = a[j];
    a[j] = tmp;
  }
  return a;
}

/**
 * Verifica explícitamente las reglas duras:
 *  1. Nadie es su propio amigo secreto.
 *  2. Cada participante da exactamente una vez (sin repetidos).
 *  3. Cada participante recibe exactamente una vez y todos reciben.
 */
function esAsignacionValida_(ids, asignacion) {
  const n = ids.length;
  if (n < 2 || asignacion.length !== n) return false;
  const dados = Object.create(null);
  const recibidos = Object.create(null);
  for (let i = 0; i < n; i++) {
    const a = asignacion[i];
    if (!a) return false;
    if (a.id === a.asignado) return false;
    if (dados[a.id] || recibidos[a.asignado]) return false;
    dados[a.id] = true;
    recibidos[a.asignado] = true;
  }
  for (let i = 0; i < n; i++) {
    if (!dados[ids[i]] || !recibidos[ids[i]]) return false;
  }
  return true;
}

function generarAsignacion_(ids) {
  for (let intento = 0; intento < 5; intento++) {
    const permutacion = sattolo_(ids.length);
    const asignacion = [];
    for (let i = 0; i < ids.length; i++) {
      asignacion.push({ id: ids[i], asignado: ids[permutacion[i]] });
    }
    if (esAsignacionValida_(ids, asignacion)) return asignacion;
  }
  fallo_('SORTEO_INVALIDO', 'No se pudo generar un sorteo válido. Inténtalo de nuevo.');
  return null;
}

/* =====================================================================
 * Acciones de la API
 * ===================================================================== */

/** crearSala: { nombreSala, participantes: [nombres] } */
function crearSala_(datos) {
  datos = datos || {};
  const nombreSala = normalizarNombreSala_(datos.nombreSala);
  const nombres = validarNombresParticipantes_(datos.participantes);

  return conBloqueo_(function () {
    const salas = leerFilas_(CONFIG.HOJA_SALAS);
    const existentes = Object.create(null);
    for (let i = 0; i < salas.length; i++) existentes[String(salas[i].idSala)] = true;

    const idSala = generarIdSala_(existentes);
    const tokenAdmin = generarTokenAdmin_();
    const ahora = new Date();

    agregarFilas_(CONFIG.HOJA_SALAS, [[idSala, nombreSala, ahora, tokenAdmin, '']]);

    const filasParticipantes = [];
    const participantes = [];
    for (let i = 0; i < nombres.length; i++) {
      const idParticipante = generarIdParticipante_();
      filasParticipantes.push([idSala, idParticipante, nombres[i], '[]', ahora]);
      participantes.push({
        id: idParticipante,
        nombre: nombres[i],
        regalos: [],
        actualizado: ahora.toISOString()
      });
    }
    agregarFilas_(CONFIG.HOJA_PARTICIPANTES, filasParticipantes);

    return {
      idSala: idSala,
      nombreSala: nombreSala,
      creada: ahora.toISOString(),
      tokenAdmin: tokenAdmin,
      sorteoRealizado: '',
      participantes: participantes
    };
  });
}

/** obtenerSala: { idSala } */
function obtenerSala_(datos) {
  datos = datos || {};
  const idSala = normalizarIdSala_(datos.idSala);
  const sala = buscarSala_(idSala);
  return datosSalaPublica_(sala);
}

/** guardarRegalos: { idSala, idParticipante, regalos: [{id?, texto, link?, nota?}] } */
function guardarRegalos_(datos) {
  datos = datos || {};
  const idSala = normalizarIdSala_(datos.idSala);
  const idParticipante = String(datos.idParticipante === null || datos.idParticipante === undefined ? '' : datos.idParticipante).trim();
  const regalos = normalizarRegalos_(datos.regalos);

  return conBloqueo_(function () {
    buscarSala_(idSala);
    const participantes = participantesDeSala_(idSala);
    let fila = null;
    for (let i = 0; i < participantes.length; i++) {
      if (String(participantes[i].idParticipante) === idParticipante) {
        fila = participantes[i];
        break;
      }
    }
    if (!fila) {
      fallo_('PARTICIPANTE_NO_ENCONTRADO', 'No encontramos tu nombre en esta sala. Recarga la página e inténtalo de nuevo.');
    }
    const ahora = new Date();
    const hoja = getHoja_(CONFIG.HOJA_PARTICIPANTES);
    hoja.getRange(fila._fila, COL.participantes.regalos, 1, 2).setValues([[JSON.stringify(regalos), ahora]]);
    return { regalos: regalos, actualizado: ahora.toISOString() };
  });
}

/**
 * editarSala: { idSala, tokenAdmin, nombreSala?, participantes?: [{id?, nombre}], anularSorteo? }
 * Si la sala ya tiene sorteo y cambia la lista de participantes, exige anularSorteo=true
 * y anula el sorteo (borra asignaciones) para obligar a sortear de nuevo.
 */
function editarSala_(datos) {
  datos = datos || {};
  const idSala = normalizarIdSala_(datos.idSala);

  return conBloqueo_(function () {
    const sala = buscarSala_(idSala);
    verificarAdmin_(sala, datos.tokenAdmin);

    const hojaSalas = getHoja_(CONFIG.HOJA_SALAS);
    const sorteoActual = aISO_(sala.sorteoRealizado);

    // 1) Nombre de la sala (se puede cambiar sin afectar el sorteo).
    if (datos.nombreSala !== undefined && datos.nombreSala !== null) {
      const nuevoNombre = normalizarNombreSala_(datos.nombreSala);
      if (nuevoNombre !== String(sala.nombreSala)) {
        hojaSalas.getRange(sala._fila, COL.salas.nombreSala).setValue(nuevoNombre);
      }
    }

    // 2) Participantes.
    if (Array.isArray(datos.participantes)) {
      const filasActuales = participantesDeSala_(idSala);
      const actualesPorId = Object.create(null);
      for (let i = 0; i < filasActuales.length; i++) {
        actualesPorId[String(filasActuales[i].idParticipante)] = filasActuales[i];
      }

      const propuestas = [];
      const nombres = [];
      for (let i = 0; i < datos.participantes.length; i++) {
        const p = datos.participantes[i] || {};
        const nombre = limpiarEspacios_(p.nombre);
        if (!nombre) continue;
        let id = String(p.id === null || p.id === undefined ? '' : p.id).trim();
        if (!id || !actualesPorId[id]) id = ''; // nuevo (o id que no pertenece a esta sala)
        propuestas.push({ id: id, nombre: nombre });
        nombres.push(nombre);
      }
      validarNombresParticipantes_(nombres);

      const usados = Object.create(null);
      const nuevas = [];
      for (let i = 0; i < propuestas.length; i++) {
        let id = propuestas[i].id;
        if (!id || usados[id]) id = generarIdParticipante_();
        while (usados[id]) id = generarIdParticipante_();
        usados[id] = true;
        nuevas.push({ id: id, nombre: propuestas[i].nombre });
      }

      // ¿Cambió la lista? (mismos ids, mismos nombres y mismo orden)
      let cambio = filasActuales.length !== nuevas.length;
      if (!cambio) {
        for (let i = 0; i < nuevas.length; i++) {
          if (String(filasActuales[i].idParticipante) !== nuevas[i].id ||
              String(filasActuales[i].nombre) !== nuevas[i].nombre) {
            cambio = true;
            break;
          }
        }
      }

      if (cambio) {
        if (sorteoActual && !datos.anularSorteo) {
          fallo_('SORTEO_ACTIVO', 'La sala ya tiene un sorteo hecho. Confirma que quieres anularlo para cambiar los participantes.');
        }

        const hojaP = getHoja_(CONFIG.HOJA_PARTICIPANTES);
        const ahora = new Date();
        const filasAGuardar = [];
        for (let i = 0; i < nuevas.length; i++) {
          const anterior = actualesPorId[nuevas[i].id];
          if (anterior) {
            // Conserva sus regalos y su fecha de actualización.
            filasAGuardar.push([
              idSala,
              nuevas[i].id,
              nuevas[i].nombre,
              JSON.stringify(parsearRegalos_(anterior.regalos)),
              anterior.actualizado || ahora
            ]);
          } else {
            filasAGuardar.push([idSala, nuevas[i].id, nuevas[i].nombre, '[]', ahora]);
          }
        }

        // Borrar las filas actuales de la sala (de abajo hacia arriba) y anexar las nuevas en orden.
        for (let i = filasActuales.length - 1; i >= 0; i--) {
          hojaP.deleteRow(filasActuales[i]._fila);
        }
        agregarFilas_(CONFIG.HOJA_PARTICIPANTES, filasAGuardar);

        // Si había sorteo, se anula por completo.
        if (sorteoActual) {
          const hojaS = getHoja_(CONFIG.HOJA_SORTEO);
          const filasSorteo = sorteoDeSala_(idSala);
          for (let i = filasSorteo.length - 1; i >= 0; i--) {
            hojaS.deleteRow(filasSorteo[i]._fila);
          }
          hojaSalas.getRange(sala._fila, COL.salas.sorteoRealizado).setValue('');
        }
      }
    }

    const salaActualizada = buscarSala_(idSala);
    return datosSalaPublica_(salaActualizada);
  });
}

/**
 * sortear: { idSala, tokenAdmin, resortear? }
 * Genera y guarda la asignación completa. Solo devuelve un resumen,
 * nunca las asignaciones (esas solo se ven con obtenerMiAmigo o verSorteo).
 */
function sortear_(datos) {
  datos = datos || {};
  const idSala = normalizarIdSala_(datos.idSala);

  return conBloqueo_(function () {
    const sala = buscarSala_(idSala);
    verificarAdmin_(sala, datos.tokenAdmin);

    const participantes = participantesDeSala_(idSala);
    if (participantes.length < CONFIG.MIN_PARTICIPANTES) {
      fallo_('MIN_PARTICIPANTES', 'Se necesitan al menos ' + CONFIG.MIN_PARTICIPANTES + ' participantes para hacer el sorteo.');
    }

    const filasSorteo = sorteoDeSala_(idSala);
    const habiaSorteo = filasSorteo.length > 0 || !!aISO_(sala.sorteoRealizado);
    if (habiaSorteo && !datos.resortear) {
      fallo_('SORTEO_YA_REALIZADO', 'El sorteo de esta sala ya se realizó. Si quieres cambiarlo, usa "Volver a sortear".');
    }

    const ids = [];
    for (let i = 0; i < participantes.length; i++) {
      ids.push(String(participantes[i].idParticipante));
    }

    const asignacion = generarAsignacion_(ids);

    const hojaSorteo = getHoja_(CONFIG.HOJA_SORTEO);
    for (let i = filasSorteo.length - 1; i >= 0; i--) {
      hojaSorteo.deleteRow(filasSorteo[i]._fila);
    }

    const fecha = new Date();
    const filas = [];
    for (let i = 0; i < asignacion.length; i++) {
      filas.push([idSala, asignacion[i].id, asignacion[i].asignado, fecha]);
    }
    agregarFilas_(CONFIG.HOJA_SORTEO, filas);

    getHoja_(CONFIG.HOJA_SALAS).getRange(sala._fila, COL.salas.sorteoRealizado).setValue(fecha);

    return {
      sorteoRealizado: fecha.toISOString(),
      participantes: ids.length,
      resorteo: habiaSorteo
    };
  });
}

/**
 * obtenerMiAmigo: { idSala, idParticipante }
 * Única acción pública sobre el sorteo. Devuelve SOLO la persona asignada
 * a quien pregunta; nunca el resto de la asignación.
 */
function obtenerMiAmigo_(datos) {
  datos = datos || {};
  const idSala = normalizarIdSala_(datos.idSala);
  const idParticipante = String(datos.idParticipante === null || datos.idParticipante === undefined ? '' : datos.idParticipante).trim();

  const sala = buscarSala_(idSala);
  const participantes = participantesDeSala_(idSala);

  let yo = null;
  for (let i = 0; i < participantes.length; i++) {
    if (String(participantes[i].idParticipante) === idParticipante) {
      yo = participantes[i];
      break;
    }
  }
  if (!yo) {
    fallo_('PARTICIPANTE_NO_ENCONTRADO', 'No encontramos tu nombre en esta sala.');
  }

  const filasSorteo = sorteoDeSala_(idSala);
  let miFila = null;
  for (let i = 0; i < filasSorteo.length; i++) {
    if (String(filasSorteo[i].idParticipante) === idParticipante) {
      miFila = filasSorteo[i];
      break;
    }
  }

  if (!miFila) {
    return { sorteoRealizado: '', asignado: null };
  }

  let asignado = null;
  for (let i = 0; i < participantes.length; i++) {
    if (String(participantes[i].idParticipante) === String(miFila.idAsignado)) {
      asignado = participantes[i];
      break;
    }
  }
  if (!asignado) {
    fallo_('SORTEO_INCONSISTENTE', 'El sorteo está incompleto. Pide al organizador que lo vuelva a hacer.');
  }

  return {
    sorteoRealizado: aISO_(sala.sorteoRealizado),
    asignado: {
      id: String(asignado.idParticipante),
      nombre: String(asignado.nombre)
    }
  };
}

/**
 * verSorteo: { idSala, tokenAdmin }
 * Solo para el organizador (exige tokenAdmin). Devuelve la asignación completa.
 */
function verSorteo_(datos) {
  datos = datos || {};
  const idSala = normalizarIdSala_(datos.idSala);
  const sala = buscarSala_(idSala);
  verificarAdmin_(sala, datos.tokenAdmin);

  const participantes = participantesDeSala_(idSala);
  const filasSorteo = sorteoDeSala_(idSala);

  const nombrePorId = Object.create(null);
  for (let i = 0; i < participantes.length; i++) {
    nombrePorId[String(participantes[i].idParticipante)] = String(participantes[i].nombre);
  }
  const asignadoPorId = Object.create(null);
  for (let i = 0; i < filasSorteo.length; i++) {
    asignadoPorId[String(filasSorteo[i].idParticipante)] = String(filasSorteo[i].idAsignado);
  }

  const asignaciones = [];
  for (let i = 0; i < participantes.length; i++) {
    const id = String(participantes[i].idParticipante);
    const idAsignado = asignadoPorId[id];
    if (!idAsignado) continue;
    asignaciones.push({
      id: id,
      nombre: String(participantes[i].nombre),
      asignado: {
        id: idAsignado,
        nombre: nombrePorId[idAsignado] || '(participante eliminado)'
      }
    });
  }

  return {
    sorteoRealizado: aISO_(sala.sorteoRealizado),
    asignaciones: asignaciones
  };
}

/* =====================================================================
 * Enrutador HTTP
 * ===================================================================== */
function ejecutar_(accion, datos) {
  try {
    let data;
    switch (String(accion || '')) {
      case 'ping':
        data = { mensaje: 'API de Amigo Secreto activa', version: 1 };
        break;
      case 'crearSala':
        data = crearSala_(datos);
        break;
      case 'obtenerSala':
        data = obtenerSala_(datos);
        break;
      case 'guardarRegalos':
        data = guardarRegalos_(datos);
        break;
      case 'editarSala':
        data = editarSala_(datos);
        break;
      case 'sortear':
        data = sortear_(datos);
        break;
      case 'obtenerMiAmigo':
        data = obtenerMiAmigo_(datos);
        break;
      case 'verSorteo':
        data = verSorteo_(datos);
        break;
      default:
        fallo_('ACCION_DESCONOCIDA', 'Acción no válida.');
    }
    return { ok: true, data: data };
  } catch (err) {
    if (err instanceof ErrorApi_) {
      return { ok: false, codigo: err.codigo, error: err.mensaje };
    }
    console.error('Error interno en Amigo Secreto: ' + (err && err.stack ? err.stack : err));
    return { ok: false, codigo: 'ERROR_INTERNO', error: 'Ocurrió un error inesperado en el servidor. Inténtalo de nuevo en unos segundos.' };
  }
}

function responder_(resultado, callback) {
  let json = JSON.stringify(resultado);
  if (callback && /^[A-Za-z_$][0-9A-Za-z_$]*$/.test(String(callback))) {
    json = json.replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    return ContentService
      .createTextOutput(String(callback) + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService
    .createTextOutput(json)
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * GET: usado por el sitio para lecturas vía JSONP (evita problemas de CORS).
 * Parámetros: accion, datos (JSON en texto) y callback (opcional).
 */
function doGet(e) {
  const p = (e && e.parameter) || {};
  let datos = {};
  if (p.datos) {
    try {
      datos = JSON.parse(p.datos);
    } catch (err) {
      return responder_({ ok: false, codigo: 'DATOS_INVALIDOS', error: 'Los datos enviados no son válidos.' }, p.callback);
    }
  }
  return responder_(ejecutar_(p.accion, datos), p.callback);
}

/**
 * POST: usado por el sitio para escrituras (texto plano con JSON en el cuerpo).
 * Cuerpo esperado: { "accion": "...", "datos": { ... } }
 */
function doPost(e) {
  let cuerpo = {};
  try {
    cuerpo = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return responder_({ ok: false, codigo: 'DATOS_INVALIDOS', error: 'Los datos enviados no son válidos.' });
  }
  return responder_(ejecutar_(cuerpo.accion, cuerpo.datos || {}));
}

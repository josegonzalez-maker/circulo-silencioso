/* Círculo Silencioso · Panel de administrador
 * Rutas: #/admin                      resumen y menú
 *        #/admin/recargas[/estado]    pagos reportados
 *        #/admin/temas                temas
 *        #/admin/tema/<id|nuevo>      editar tema y sus videos
 *        #/admin/video/<id>           editar video
 *        #/admin/video/nuevo/<temaId> nuevo video
 *        #/admin/usuarios             usuarios
 *        #/admin/usuario/<id>         detalle de usuario
 *        #/admin/precios              tabulador, paquetes y promociones
 *        #/admin/paquete/<id|nuevo>
 *        #/admin/promocion/<id|nuevo>
 *        #/admin/ajustes              configuración general
 *        #/admin/asistente            asistente de precios y paquetes recomendados
 *        #/admin/sugerencias[/todas]  sugerencias de los usuarios
 *        #/admin/salas, sala/<id|nueva>  salas de conversación
 */
window.PanelAdmin = (function () {
  'use strict';
  let CS; // herramientas compartidas de app.js
  const q = (sel) => CS.$app.querySelector(sel);

  // ------------------------------------------------------------ utilidades
  function campo(etiqueta, nombre, valor, tipo, extra) {
    return `<label class="campo"><span>${etiqueta}</span>
      <input name="${nombre}" type="${tipo || 'text'}" value="${CS.esc(valor == null ? '' : valor)}" ${extra || ''}></label>`;
  }
  function area(etiqueta, nombre, valor, extra) {
    return `<label class="campo"><span>${etiqueta}</span>
      <textarea name="${nombre}" rows="4" ${extra || ''}>${CS.esc(valor || '')}</textarea></label>`;
  }
  function casilla(etiqueta, nombre, marcado, ayuda) {
    return `<label class="casilla"><input type="checkbox" name="${nombre}" ${marcado ? 'checked' : ''}>
      <span>${etiqueta}${ayuda ? `<small>${ayuda}</small>` : ''}</span></label>`;
  }
  function lista(etiqueta, nombre, opciones, valor) {
    return `<label class="campo"><span>${etiqueta}</span><select name="${nombre}">
      ${opciones.map(([v, t]) => `<option value="${CS.esc(v)}" ${String(v) === String(valor) ? 'selected' : ''}>${CS.esc(t)}</option>`).join('')}
      </select></label>`;
  }
  const entero = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; };
  const decimal = (v) => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? n : null; };
  const textoONull = (v) => { const t = String(v || '').trim(); return t || null; };
  const dinero = (n, moneda) => `${Number(n).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${CS.esc(moneda || '')}`;
  function chequear(r) { if (r && r.error) throw r.error; return r ? r.data : null; }

  const CONCEPTOS = {
    gratuita: 'Asignación gratuita (prueba)',
    promocion: 'Promoción',
    pago_movil: 'Pago móvil',
    transferencia: 'Transferencia',
    binance_pay: 'Binance Pay',
    bienvenida: 'Bienvenida'
  };
  const METODOS = { pago_movil: 'Pago móvil', transferencia: 'Transferencia', binance_pay: 'Binance Pay' };
  const PAGOS = ['transferencia', 'pago_movil', 'binance_pay'];

  // Datos que se piden para cada forma de pago (el usuario los ve al recargar)
  const CAMPOS_PAGO = {
    pago_movil: [['banco', 'Banco'], ['telefono', 'Teléfono'], ['documento', 'Cédula o RIF'], ['titular', 'Titular']],
    transferencia: [['banco', 'Banco'], ['cuenta', 'Número de cuenta'], ['tipo_cuenta', 'Tipo de cuenta'], ['documento', 'Cédula o RIF'], ['titular', 'Titular']],
    binance_pay: [['pay_id', 'Pay ID'], ['usuario', 'Usuario de Binance'], ['correo', 'Correo de Binance']]
  };

  const TIPOS_ESTUDIO = {
    tema: ['Tema', 'Conjunto de videos. Se mide el avance de visualización.'],
    taller: ['Taller', 'Se mide el avance y puede tener evaluaciones entre videos, que no bloquean los siguientes.'],
    curso: ['Curso', 'Precio único y videos en secuencia. Cada evaluación debe aprobarse para abrir los siguientes videos.']
  };
  const estrellas = (n) => n ? '★'.repeat(n) + '☆'.repeat(5 - n) : '';

  /* ---------------------------------------------- asistente de precios
   * Precio sugerido = puntos por duración × profundidad × valor × demanda,
   * redondeado a una escala corta de precios (1…15 tokens).
   * Referencia: 1 token ≈ 0,10 USD, video promedio 3–5 tokens, y que el
   * paquete más vendido alcance para 25–35 videos (≈ 1 por día). */
  const PROFUNDIDAD = {
    1: ['Introductorio', 0.8, 'Conceptos básicos, primer contacto con el tema'],
    2: ['Intermedio', 1, 'Desarrolla el tema con ejemplos'],
    3: ['Avanzado', 1.3, 'Requiere bases previas, profundiza'],
    4: ['Experto', 1.6, 'Especializado, difícil de encontrar en otro lugar']
  };
  const VALOR = {
    1: ['Reflexión o inspiración', 0.9, 'Motiva o invita a pensar'],
    2: ['Práctico', 1, 'Enseña a hacer algo concreto'],
    3: ['Método completo', 1.25, 'Entrega una herramienta o técnica aplicable de principio a fin']
  };
  const ESCALA = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15];
  const META_VIDEOS = [25, 35]; // videos al mes que debería rendir el paquete más vendido

  function puntosDuracion(min) {
    if (!min) return [3, 'Duración desconocida: se asume 15–25 min'];
    if (min <= 10) return [2, 'Corto (hasta 10 min)'];
    if (min <= 25) return [3, 'Medio (11–25 min)'];
    if (min <= 45) return [4, 'Largo (26–45 min)'];
    if (min <= 75) return [6, 'Extenso (46–75 min)'];
    return [8, 'Muy extenso (más de 75 min)'];
  }
  // Interés del público: desbloqueos de los últimos 30 días frente a la mediana de los videos
  function factorDemanda(d30, mediana) {
    if (d30 == null || !mediana || mediana < 3) return [1, 'Interés: aún sin datos suficientes'];
    const r = d30 / mediana;
    if (r >= 2) return [1.15, 'Interés: muy solicitado'];
    if (r >= 1.3) return [1.08, 'Interés: más solicitado que el promedio'];
    if (r <= 0.4) return [0.85, 'Interés: poco solicitado (un precio menor invita a probarlo)'];
    if (r <= 0.7) return [0.92, 'Interés: algo por debajo del promedio'];
    return [1, 'Interés: promedio'];
  }
  const aEscala = (n) => ESCALA.reduce((m, x) => (Math.abs(x - n) < Math.abs(m - n) ? x : m), ESCALA[0]);
  function sugerirPrecio({ minutos, profundidad, valor, d30, mediana }) {
    const [pd, td] = puntosDuracion(minutos);
    const [, fp] = PROFUNDIDAD[profundidad] || [, 1];
    const [, fv] = VALOR[valor] || [, 1];
    const [fd, tdem] = factorDemanda(d30, mediana);
    const tokens = aEscala(pd * fp * fv * fd);
    return {
      tokens,
      detalle: [`${td}: ${pd} tokens base`,
        profundidad ? `Profundidad ${PROFUNDIDAD[profundidad][0].toLowerCase()}: ×${fp}` : 'Profundidad sin indicar: ×1',
        valor ? `Valor ${VALOR[valor][0].toLowerCase()}: ×${fv}` : 'Valor sin indicar: ×1',
        `${tdem}${fd !== 1 ? `: ×${fd}` : ''}`]
    };
  }
  const mediana = (arr) => {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b), m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  // Curso: 25 % menos que comprar sus videos por separado, en múltiplos de 5
  const precioCurso = (suma) => Math.max(5, Math.round((suma * 0.75) / 5) * 5);

  // Paquetes recomendados: escalera de bonos (0 %, 20 %, 30 %, 50 %) y un ancla "Más elegido"
  const PAQUETES_IDEALES = [
    { nombre: 'Inicio', tokens: 50, tokens_bono: 0, etiqueta: null, descripcion: 'Para conocer la app' },
    { nombre: 'Esencial', tokens: 100, tokens_bono: 20, etiqueta: 'Más elegido', descripcion: 'Ideal para un mes de práctica diaria' },
    { nombre: 'Círculo', tokens: 200, tokens_bono: 60, etiqueta: 'Mejor valor', descripcion: 'Para quienes siguen varios cursos' },
    { nombre: 'Maestría', tokens: 400, tokens_bono: 200, etiqueta: 'Máximo ahorro', descripcion: 'El mejor precio por token' }
  ];
  // Redondeo "comercial" del precio de un paquete
  function precioBonito(n) {
    if (n >= 1000) return Math.round(n / 50) * 50;
    if (n >= 100) return Math.round(n / 10) * 10;
    if (n >= 20) return Math.round(n);
    return Math.round(n * 2) / 2;
  }

  function pantalla(titulo, cuerpo, conVolver = true) {
    CS.$app.innerHTML = CS.barra(titulo, { volver: conVolver }) + `<div class="contenido admin">${cuerpo}</div>`;
    CS.enlazarVolver();
  }

  // Reduce la imagen (máx. 1280 px, JPEG) y la sube al bucket público "portadas"
  async function subirImagen(archivo, carpeta) {
    const bmp = await createImageBitmap(archivo);
    const escala = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.round(bmp.width * escala);
    lienzo.height = Math.round(bmp.height * escala);
    lienzo.getContext('2d').drawImage(bmp, 0, 0, lienzo.width, lienzo.height);
    const blob = await new Promise((r) => lienzo.toBlob(r, 'image/jpeg', 0.85));
    const ruta = `${carpeta}/${crypto.randomUUID()}.jpg`;
    chequear(await CS.sb.storage.from('portadas').upload(ruta, blob, { contentType: 'image/jpeg' }));
    return CS.sb.storage.from('portadas').getPublicUrl(ruta).data.publicUrl;
  }

  // Campo de imagen con vista previa; devuelve función que sube si hay archivo nuevo
  function campoImagen(etiqueta, nombre, url) {
    return `<div class="campo"><span>${etiqueta}</span>
      <label class="imagen-prev" data-imagen="${nombre}" ${url ? `style="background-image:url('${CS.esc(url)}')"` : ''}>
        <span>${url ? 'Cambiar imagen' : 'Elegir imagen'}</span>
        <input type="file" name="${nombre}" accept="image/*" hidden>
      </label>
      ${url ? `<label class="casilla"><input type="checkbox" name="${nombre}_quitar"><span>Quitar imagen</span></label>` : ''}
    </div>`;
  }
  function enlazarImagenes(form) {
    form.querySelectorAll('[data-imagen] input[type=file]').forEach((inp) => {
      inp.onchange = () => {
        const f = inp.files[0];
        if (!f) return;
        const caja = inp.closest('[data-imagen]');
        caja.style.backgroundImage = `url('${URL.createObjectURL(f)}')`;
        caja.querySelector('span').textContent = 'Cambiar imagen';
      };
    });
  }
  async function urlImagen(form, nombre, actual, carpeta) {
    const inp = form.querySelector(`input[name=${nombre}]`);
    if (inp && inp.files[0]) return await subirImagen(inp.files[0], carpeta);
    const quitar = form.querySelector(`input[name=${nombre}_quitar]`);
    if (quitar && quitar.checked) return null;
    return actual || null;
  }

  /* Interpreta el enlace de un mensaje de Telegram ("Copiar enlace"):
   *   https://t.me/c/1234567890/45        canal privado  -> chat -1001234567890, mensaje 45
   *   https://t.me/c/1234567890/12/45     canal privado con temas -> mensaje 45
   *   https://t.me/micanal/45             canal público  -> @micanal, mensaje 45 */
  function leerEnlaceTelegram(enlace) {
    const t = String(enlace || '').trim().replace(/[?#].*$/, '').replace(/\/+$/, '');
    let m = t.match(/^(?:https?:\/\/)?(?:t|telegram)\.me\/c\/(\d+)\/(?:\d+\/)?(\d+)$/i);
    if (m) return { telegram_chat_id: Number('-100' + m[1]), telegram_canal: null, telegram_message_id: Number(m[2]) };
    m = t.match(/^(?:https?:\/\/)?(?:t|telegram)\.me\/([A-Za-z][\w]{3,})\/(\d+)$/i);
    if (m && m[1].toLowerCase() !== 'c') return { telegram_chat_id: null, telegram_canal: m[1], telegram_message_id: Number(m[2]) };
    return null;
  }

  // -------------------------------------------------------------- resumen
  async function vistaResumen() {
    CS.cargando();
    const r = chequear(await CS.sb.rpc('admin_resumen'));
    const tarjeta = (n, t, ruta, alerta) => `<a class="stat${alerta ? ' alerta' : ''}" href="#/admin/${ruta}"><strong>${n}</strong><span>${t}</span></a>`;
    const item = (ruta, titulo, sub, badge) => `<a class="menu-item" href="#/admin/${ruta}">
      <span><strong>${titulo}</strong><small>${sub}</small></span>${badge ? `<span class="badge">${badge}</span>` : '<span class="flecha">›</span>'}</a>`;
    pantalla('Administración', `
      <div class="stats">
        ${tarjeta(r.recargas_pendientes, 'Recargas por validar', 'recargas', r.recargas_pendientes > 0)}
        ${tarjeta(r.usuarios, `Usuarios (${r.usuarios_nuevos_7d} esta semana)`, 'usuarios')}
        ${tarjeta(r.videos, `Videos en ${r.temas} temas`, 'temas', r.videos_sin_enlace > 0)}
        ${tarjeta(r.tokens_acreditados, `Tokens vendidos · ${r.tokens_consumidos} usados`, 'usuarios')}
      </div>
      ${r.videos_sin_enlace ? `<div class="aviso">${r.videos_sin_enlace} video(s) activos no tienen enlace de Telegram.</div>` : ''}
      ${r.metodos_pago ? '' : '<div class="aviso">Aún no hay formas de pago: los usuarios no sabrán cómo pagarte. Agrégalas en <b>Formas de pago</b>.</div>'}
      <div class="menu">
        ${item('recargas', 'Recargas', 'Valida pagos y acredita tokens', r.recargas_pendientes || '')}
        ${item('evaluaciones', 'Evaluaciones', 'Califica con estrellas y aprueba', r.evaluaciones_pendientes || '')}
        ${item('reportes', 'Ingresos y reportes', 'Ganancias del mes, ingresos por video y PDF')}
        ${item('temas', 'Temas, talleres y cursos', 'Videos, secuencia, evaluaciones y avance')}
        ${item('usuarios', 'Usuarios', 'Saldos, niveles, suspensiones y permisos')}
        ${item('pruebas', 'Pruebas de nivel', 'Cuestionarios para subir de nivel (0 a 7)')}
        ${item('sugerencias', 'Sugerencias', 'Ideas y comentarios de los usuarios', r.sugerencias_nuevas || '')}
        ${item('salas', 'Salas de conversación', `${r.conectados_chat} conectado(s) ahora · crear y moderar salas`)}
        ${item('pagos', 'Formas de pago', 'Pago móvil, transferencia y Binance Pay')}
        ${item('precios', 'Tokens y precios', 'Tabulador, paquetes y promociones')}
        ${item('asistente', 'Asistente de precios', 'Precio sugerido por video y paquetes recomendados')}
        ${item('ajustes', 'Ajustes', 'Bienvenida y usuarios nuevos')}
      </div>`, false);
  }

  // ------------------------------------------------------------- recargas
  async function vistaRecargas(filtro) {
    const est = ['pendiente', 'aprobada', 'rechazada'].includes(filtro) ? filtro : 'pendiente';
    CS.cargando();
    const datos = chequear(await CS.sb.from('recargas')
      .select('*, usuario:perfiles!recargas_usuario_id_fkey(nombre, correo, saldo_tokens), paquete:paquetes(nombre), promocion:promociones(nombre), metodo:metodos_pago(nombre)')
      .eq('estado', est).order('creado_en', { ascending: est === 'pendiente' }).limit(100));
    const pestanas = [['pendiente', 'Pendientes'], ['aprobada', 'Aprobadas'], ['rechazada', 'Rechazadas']]
      .map(([v, t]) => `<a href="#/admin/recargas/${v}" class="${v === est ? 'activa' : ''}">${t}</a>`).join('');

    pantalla('Recargas', `<nav class="pestanas">${pestanas}</nav>
      ${datos.length ? datos.map((r) => `
        <div class="tarjeta" data-id="${r.id}">
          <div class="fila"><strong>${CS.esc(r.usuario ? r.usuario.nombre || r.usuario.correo : '—')}</strong><span>${CS.fecha(r.creado_en)}</span></div>
          <div class="fila"><span>Correo</span><span>${CS.esc(r.usuario ? r.usuario.correo : '')}</span></div>
          <div class="fila"><span>Monto</span><strong>${dinero(r.monto, r.moneda)}</strong></div>
          <div class="fila"><span>Forma de pago</span><span>${METODOS[r.metodo_pago] || '—'}${r.metodo ? ' · ' + CS.esc(r.metodo.nombre) : ''}</span></div>
          <div class="fila"><span>${r.metodo_pago === 'binance_pay' ? 'Cuenta que pagó' : 'Banco de origen'}</span><span>${CS.esc(r.banco || '—')}</span></div>
          <div class="fila"><span>Referencia</span><strong>${CS.esc(r.referencia)}</strong></div>
          <div class="fila"><span>Fecha del pago</span><span>${CS.esc(r.fecha_pago)}</span></div>
          ${r.paquete ? `<div class="fila"><span>Paquete</span><span>${CS.esc(r.paquete.nombre)}</span></div>` : ''}
          ${r.promocion ? `<div class="fila"><span>Promoción</span><span>${CS.esc(r.promocion.nombre)}</span></div>` : ''}
          <div class="fila"><span>Tokens solicitados</span><span>${r.tokens_solicitados ?? '—'}</span></div>
          ${r.estado === 'aprobada' ? `<div class="fila"><span>Tokens acreditados</span><strong class="mas">+${r.tokens_asignados}</strong></div>` : ''}
          ${r.nota_admin ? `<div class="fila"><span>Nota</span><span>${CS.esc(r.nota_admin)}</span></div>` : ''}
          <div class="acciones-fila">
            ${r.comprobante_path ? `<button class="btn sec" data-ver="${CS.esc(r.comprobante_path)}">Ver comprobante</button>` : '<span class="chip">Sin comprobante</span>'}
            ${r.estado === 'pendiente' ? `
              <button class="btn" data-aprobar="${r.id}">Aprobar</button>
              <button class="btn peligro" data-rechazar="${r.id}">Rechazar</button>` : ''}
          </div>
        </div>`).join('')
        : `<div class="vacio"><p>No hay recargas ${est === 'pendiente' ? 'pendientes' : est === 'aprobada' ? 'aprobadas' : 'rechazadas'}.</p></div>`}`);

    const porId = Object.fromEntries(datos.map((r) => [r.id, r]));
    const tabulador = est === 'pendiente'
      ? chequear(await CS.sb.from('tabulador').select('moneda, precio_por_token').eq('activo', true)) : [];

    CS.$app.querySelectorAll('[data-ver]').forEach((b) => { b.onclick = () => verComprobante(b.dataset.ver); });
    CS.$app.querySelectorAll('[data-aprobar]').forEach((b) => {
      b.onclick = async () => {
        const r = porId[b.dataset.aprobar];
        const tasa = tabulador.find((t) => t.moneda === r.moneda);
        const sugerido = r.tokens_solicitados || (tasa ? Math.floor(r.monto / tasa.precio_por_token) : '');
        const fd = await CS.dialogo({
          titulo: 'Aprobar recarga',
          texto: `Confirma que recibiste ${Number(r.monto).toFixed(2)} ${r.moneda} con referencia ${r.referencia}.`,
          campos: campo('Tokens a acreditar', 'tokens', sugerido, 'number', 'min="1" inputmode="numeric" required') +
            (tasa ? `<p class="ayuda">Según el tabulador: ${tasa.precio_por_token} ${CS.esc(r.moneda)} por token.</p>` : '') +
            lista('Concepto del ingreso', 'concepto', Object.entries(METODOS), r.metodo_pago || 'transferencia') +
            campo('Nota (opcional)', 'nota', ''),
          aceptar: 'Aprobar y acreditar'
        });
        if (!fd) return;
        const tokens = entero(fd.get('tokens'));
        if (!tokens || tokens <= 0) { CS.aviso('Indica una cantidad de tokens mayor a 0.', 'error'); return; }
        try {
          chequear(await CS.sb.rpc('aprobar_recarga', {
            p_recarga_id: r.id, p_tokens: tokens, p_nota: textoONull(fd.get('nota')), p_concepto: fd.get('concepto')
          }));
          CS.aviso(`Se acreditaron ${tokens} tokens.`);
          vistaRecargas(est);
        } catch (e) { CS.aviso(CS.traducirError(e), 'error'); }
      };
    });
    CS.$app.querySelectorAll('[data-rechazar]').forEach((b) => {
      b.onclick = async () => {
        const fd = await CS.dialogo({
          titulo: 'Rechazar recarga',
          texto: 'El usuario verá este motivo en su notificación.',
          campos: campo('Motivo', 'nota', 'No encontramos el pago con esa referencia.'),
          aceptar: 'Rechazar', peligro: true
        });
        if (!fd) return;
        try {
          chequear(await CS.sb.rpc('rechazar_recarga', { p_recarga_id: b.dataset.rechazar, p_nota: textoONull(fd.get('nota')) }));
          CS.aviso('Recarga rechazada.');
          vistaRecargas(est);
        } catch (e) { CS.aviso(CS.traducirError(e), 'error'); }
      };
    });
  }

  async function verComprobante(ruta) {
    try {
      const d = chequear(await CS.sb.storage.from('comprobantes').createSignedUrl(ruta, 300));
      const fondo = document.createElement('div');
      fondo.className = 'fondo-dialogo visor';
      fondo.innerHTML = `<div class="visor-img"><img src="${CS.esc(d.signedUrl)}" alt="Comprobante"><button class="btn sec">Cerrar</button></div>`;
      fondo.onclick = (e) => { if (e.target === fondo || e.target.tagName === 'BUTTON') fondo.remove(); };
      document.body.appendChild(fondo);
    } catch (e) { CS.aviso(CS.traducirError(e), 'error'); }
  }

  // ---------------------------------------------------------------- temas
  async function vistaTemas() {
    CS.cargando();
    const temas = chequear(await CS.sb.from('temas_resumen').select('*').order('orden').order('creado_en'));
    pantalla('Temas, talleres y cursos', `
      <a class="btn" href="#/admin/tema/nuevo" style="margin-bottom:14px">+ Nuevo tema, taller o curso</a>
      ${temas.length ? `<div class="menu">${temas.map((t) => `
        <a class="menu-item" href="#/admin/tema/${t.id}">
          <span class="con-imagen">
            <span class="mini-img" ${t.portada_url ? `style="background-image:url('${CS.esc(t.portada_url)}')"` : ''}></span>
            <span><strong>${CS.esc(t.nombre)} <span class="chip tipo-${t.tipo}">${TIPOS_ESTUDIO[t.tipo][0]}</span></strong>
            <small>${t.cantidad_videos} video(s) activos${t.tipo === 'curso' ? ` · ${t.costo_tokens ? t.costo_tokens + ' tokens' : 'Gratis'}` : ''}${t.activo ? '' : ' · <b class="oculto">Oculto</b>'}</small></span>
          </span><span class="flecha">›</span>
        </a>`).join('')}</div>`
        : '<div class="vacio"><p>Crea tu primer tema para empezar a agregar videos.</p></div>'}`);
  }

  async function vistaTema(id) {
    CS.cargando();
    const nuevo = id === 'nuevo';
    let t = { nombre: '', descripcion: '', portada_url: null, orden: 0, activo: true, tipo: 'tema', costo_tokens: null };
    let videos = [], evals = {}, avance = [], inscritos = 0;
    if (!nuevo) {
      const [rt, rv, re, ra, ri] = await Promise.all([
        CS.sb.from('temas').select('*').eq('id', id).maybeSingle(),
        CS.sb.from('videos').select('*, videos_telegram(video_id)').eq('tema_id', id).order('orden').order('creado_en'),
        CS.sb.from('evaluaciones').select('id, video_id, titulo, activo, videos!inner(tema_id)').eq('videos.tema_id', id),
        CS.sb.rpc('admin_avance_tema', { p_tema: id }),
        CS.sb.from('inscripciones').select('usuario_id', { count: 'exact', head: true }).eq('tema_id', id)
      ]);
      t = chequear(rt);
      videos = chequear(rv);
      evals = Object.fromEntries((chequear(re) || []).map((e) => [e.video_id, e]));
      avance = chequear(ra) || [];
      if (ri.error) throw ri.error;
      inscritos = ri.count || 0;
      if (!t) { CS.aviso('Tema no encontrado.', 'error'); CS.ir('admin/temas'); return; }
    }
    const conEnlace = (v) => Array.isArray(v.videos_telegram) ? v.videos_telegram.length > 0 : !!v.videos_telegram;
    const activos = videos.filter((v) => v.activo).length;
    const conEval = t.tipo !== 'tema';

    pantalla(nuevo ? 'Nuevo' : TIPOS_ESTUDIO[t.tipo][0], `
      <form class="tarjeta" id="f" novalidate>
        ${lista('Tipo de estudio', 'tipo', Object.entries(TIPOS_ESTUDIO).map(([k, v]) => [k, v[0]]), t.tipo)}
        <p class="ayuda" id="tipo-ayuda">${TIPOS_ESTUDIO[t.tipo][1]}</p>
        ${campo('Nombre', 'nombre', t.nombre, 'text', 'required maxlength="120"')}
        <div id="precio-curso" ${t.tipo === 'curso' ? '' : 'hidden'}>
          ${campo('Precio del curso completo (tokens)', 'costo_tokens', t.costo_tokens ?? '', 'number', 'min="0" inputmode="numeric"')}
          <p class="ayuda">Al inscribirse, el estudiante paga una sola vez y obtiene todos los videos del curso; se van abriendo al aprobar cada evaluación. 0 = gratis.</p>
        </div>
        ${lista('¿Quién puede verlo?', 'nivel_minimo', NIVEL_MINIMO, String(t.nivel_minimo || 0))}
        <p class="ayuda">Los usuarios con nivel menor lo verán con candado y no podrán desbloquearlo ni inscribirse.</p>
        ${area('Descripción', 'descripcion', t.descripcion)}
        ${campoImagen('Imagen de portada', 'portada', t.portada_url)}
        ${campo('Orden en la lista', 'orden', t.orden, 'number', 'inputmode="numeric"')}
        <p class="ayuda">Los de número menor aparecen primero en el inicio.</p>
        ${casilla('Visible para los usuarios', 'activo', t.activo)}
        <p class="error"></p>
        <button class="btn" type="submit">${nuevo ? 'Crear' : 'Guardar cambios'}</button>
      </form>
      ${nuevo ? '' : `
        <div class="seccion-titulo"><h3>${t.tipo === 'curso' ? 'Secuencia del curso' : 'Videos'}</h3>
          <a class="btn chico" href="#/admin/video/nuevo/${t.id}">+ Agregar video</a></div>
        ${t.tipo === 'curso' ? '<p class="ayuda" style="margin-top:0">Ordena los videos con las flechas. Cada evaluación debe aprobarse para abrir los videos que siguen.</p>' : ''}
        ${videos.length ? `<div class="menu secuencia">${videos.map((v, i) => {
          const ev = evals[v.id];
          return `<div class="menu-item paso-video">
            <span class="num">${i + 1}</span>
            <a class="paso-info" href="#/admin/video/${v.id}"><strong>${CS.esc(v.titulo)}</strong>
              <small>${t.tipo === 'curso' ? '' : (v.costo_tokens ? v.costo_tokens + ' tokens' : 'Gratis') + (v.gratis_para_nuevos ? ' · gratis para nuevos' : '') + ' · '}${v.duracion_seg ? CS.duracion(v.duracion_seg) : ''}${v.nivel_minimo ? ` · Nivel ${v.nivel_minimo}+` : ''}${v.activo ? '' : ' · <b class="oculto">Oculto</b>'}${conEnlace(v) ? '' : ' · <b class="oculto">Sin enlace de Telegram</b>'}</small>
              ${conEval ? `<small class="eval-marca ${ev ? (ev.activo ? 'si' : 'off') : ''}">${ev ? `📝 ${CS.esc(ev.titulo)}${ev.activo ? '' : ' (desactivada)'}` : 'Sin evaluación'}</small>` : ''}</a>
            <span class="paso-acciones">
              ${conEval ? `<a class="btn chico sec" href="#/admin/evaluacion/${v.id}">${ev ? 'Evaluación' : '+ Evaluación'}</a>` : ''}
              <button class="flechita" data-mover="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="Subir">▲</button>
              <button class="flechita" data-mover="${i}" data-dir="1" ${i === videos.length - 1 ? 'disabled' : ''} aria-label="Bajar">▼</button>
            </span>
          </div>`;
        }).join('')}</div>` : '<div class="vacio"><p>Aún no tiene videos.</p></div>'}

        <div class="seccion-titulo"><h3>Avance de los estudiantes</h3></div>
        ${t.tipo === 'curso' ? `<p class="ayuda" style="margin-top:0">${inscritos} inscrito(s).</p>` : ''}
        ${avance.length ? `<div class="tarjeta">${avance.map((a) => `
          <a class="fila avance-fila" href="#/admin/usuario/${a.id}">
            <span><strong>${CS.esc(a.nombre)}</strong><br>
              <small style="color:var(--gris)">${a.vistos} de ${activos} videos vistos${conEval ? ` · ${a.aprobadas} evaluación(es) aprobada(s)${a.pendientes ? ` · <b>${a.pendientes} por revisar</b>` : ''}` : ''}${a.estrellas ? ` · <span class="estrellas">${estrellas(Math.round(a.estrellas))}</span> ${a.estrellas}` : ''}</small>
              <span class="progreso"><span style="width:${activos ? Math.min(100, Math.round(a.vistos / activos * 100)) : 0}%"></span></span></span>
            <span class="flecha">›</span>
          </a>`).join('')}</div>` : '<p class="ayuda">Aún ningún estudiante ha empezado.</p>'}
        <button class="btn peligro" id="borrar" style="margin-top:20px">Eliminar</button>`}`);

    const f = q('#f');
    enlazarImagenes(f);
    f.tipo.onchange = () => {
      q('#tipo-ayuda').textContent = TIPOS_ESTUDIO[f.tipo.value][1];
      q('#precio-curso').hidden = f.tipo.value !== 'curso';
    };
    CS.$app.querySelectorAll('[data-mover]').forEach((b) => {
      b.onclick = async () => {
        const i = Number(b.dataset.mover), j = i + Number(b.dataset.dir);
        const orden = videos.slice();
        [orden[i], orden[j]] = [orden[j], orden[i]];
        b.disabled = true;
        try {
          // Se renumera toda la secuencia (10, 20, 30…) para que no haya empates
          await Promise.all(orden.map((v, k) => (v.orden === (k + 1) * 10 ? null
            : CS.sb.from('videos').update({ orden: (k + 1) * 10 }).eq('id', v.id).then(chequear))));
          vistaTema(t.id);
        } catch (e) { CS.aviso(CS.traducirError(e), 'error'); b.disabled = false; }
      };
    });
    f.onsubmit = (e) => {
      e.preventDefault();
      CS.enviar(f, async () => {
        const nombre = f.nombre.value.trim();
        if (!nombre) throw new Error('Escribe el nombre.');
        const tipo = f.tipo.value;
        const costo = tipo === 'curso' ? entero(f.costo_tokens.value) : null;
        if (tipo === 'curso' && (costo == null || costo < 0)) throw new Error('Indica el precio del curso en tokens (0 si es gratis).');
        if (!nuevo && tipo !== t.tipo && Object.keys(evals).length && tipo === 'tema') {
          throw new Error('Tiene evaluaciones: elimínalas antes de convertirlo en tema, o elige taller.');
        }
        const datos = {
          nombre, tipo, costo_tokens: costo, nivel_minimo: Number(f.nivel_minimo.value) || 0,
          descripcion: textoONull(f.descripcion.value),
          orden: entero(f.orden.value) || 0,
          activo: f.activo.checked,
          portada_url: await urlImagen(f, 'portada', t.portada_url, 'temas')
        };
        if (nuevo) {
          const creado = chequear(await CS.sb.from('temas').insert(datos).select('id').single());
          CS.aviso('Tema creado. Ahora agrega sus videos.');
          CS.ir('admin/tema/' + creado.id);
        } else {
          chequear(await CS.sb.from('temas').update(datos).eq('id', t.id));
          CS.aviso('Cambios guardados.');
          vistaTema(t.id);
        }
      });
    };
    const borrar = q('#borrar');
    if (borrar) borrar.onclick = async () => {
      if (videos.length) {
        CS.aviso('Este tema tiene videos. Elimínalos primero o desmarca "Visible" para ocultarlo.', 'error');
        return;
      }
      const ok = await CS.dialogo({ titulo: 'Eliminar tema', texto: `Se eliminará "${t.nombre}". Esta acción no se puede deshacer.`, aceptar: 'Eliminar', peligro: true });
      if (!ok) return;
      try {
        chequear(await CS.sb.from('temas').delete().eq('id', t.id));
        CS.aviso('Tema eliminado.');
        CS.ir('admin/temas');
      } catch (e) { CS.aviso(CS.traducirError(e), 'error'); }
    };
  }

  // ---------------------------------------------------------------- videos
  async function vistaVideo(id, temaId) {
    CS.cargando();
    const nuevo = id === 'nuevo';
    const temas = chequear(await CS.sb.from('temas').select('id, nombre, tipo').order('orden').order('creado_en'));
    let v = { tema_id: temaId, titulo: '', descripcion: '', miniatura_url: null, duracion_seg: null,
      costo_tokens: 0, gratis_para_nuevos: false, orden: 0, activo: true };
    if (nuevo && temaId) {
      // Un video nuevo va al final de la secuencia
      const ult = chequear(await CS.sb.from('videos').select('orden').eq('tema_id', temaId).order('orden', { ascending: false }).limit(1));
      v.orden = ult.length ? ult[0].orden + 10 : 10;
    }
    const tipoDe = (tid) => (temas.find((x) => x.id === tid) || {}).tipo || 'tema';
    let tg = null;
    let nAccesos = 0;
    if (!nuevo) {
      const [rv, rt, ra] = await Promise.all([
        CS.sb.from('videos').select('*').eq('id', id).maybeSingle(),
        CS.sb.from('videos_telegram').select('*').eq('video_id', id).maybeSingle(),
        CS.sb.from('accesos').select('usuario_id', { count: 'exact', head: true }).eq('video_id', id)
      ]);
      v = chequear(rv);
      tg = chequear(rt);
      if (ra.error) throw ra.error;
      nAccesos = ra.count || 0;
      if (!v) { CS.aviso('Video no encontrado.', 'error'); CS.ir('admin/temas'); return; }
    }
    if (!temas.length) { CS.aviso('Primero crea un tema.', 'error'); CS.ir('admin/tema/nuevo'); return; }

    pantalla(nuevo ? 'Nuevo video' : 'Editar video', `
      <form class="tarjeta" id="f" novalidate>
        ${lista('Tema, taller o curso', 'tema_id', temas.map((t) => [t.id, `${t.nombre} (${TIPOS_ESTUDIO[t.tipo][0]})`]), v.tema_id)}
        ${campo('Título', 'titulo', v.titulo, 'text', 'required maxlength="160"')}
        ${area('Descripción', 'descripcion', v.descripcion)}
        ${campo('Enlace del video en Telegram', 'enlace', tg ? tg.enlace : '', 'url', 'placeholder="https://t.me/c/…/…" inputmode="url"')}
        <p class="ayuda">En el canal, mantén presionado el video → <b>Copiar enlace</b>, y pégalo aquí.</p>
        ${campo('Duración (minutos)', 'minutos', v.duracion_seg ? Math.round(v.duracion_seg / 60) : '', 'number', 'min="0" inputmode="numeric"')}
        <div class="dos-col">
          ${lista('Profundidad', 'nivel_profundidad', [['', 'Sin indicar'], ...Object.entries(PROFUNDIDAD).map(([k, [t]]) => [k, t])], v.nivel_profundidad || '')}
          ${lista('Valor que entrega', 'nivel_valor', [['', 'Sin indicar'], ...Object.entries(VALOR).map(([k, [t]]) => [k, t])], v.nivel_valor || '')}
        </div>
        <p class="ayuda" id="nivel-ayuda"></p>
        <div id="precio-video">
          <div class="sugerencia-precio" id="sugerido"></div>
          ${campo('Costo en tokens', 'costo_tokens', v.costo_tokens, 'number', 'min="0" inputmode="numeric"')}
          <p class="ayuda">Costo 0 = gratis para todos.</p>
          ${casilla('Gratis para usuarios nuevos', 'gratis_para_nuevos', v.gratis_para_nuevos, 'Los usuarios recién registrados lo ven sin pagar (los días se definen en Ajustes).')}
        </div>
        <p class="ayuda" id="precio-curso-nota" hidden>Este video es parte de un curso: se paga con el precio del curso completo.</p>
        ${lista('¿Quién puede verlo?', 'nivel_minimo', NIVEL_MINIMO, String(v.nivel_minimo || 0))}
        <p class="ayuda">Si el tema ya pide un nivel, se usa el mayor de los dos.</p>
        ${campoImagen('Miniatura', 'miniatura', v.miniatura_url)}
        ${campo('Orden (posición en la secuencia)', 'orden', v.orden, 'number', 'inputmode="numeric"')}
        <p class="ayuda">Número menor = va antes. También puedes ordenarlos con las flechas en la lista de videos.</p>
        ${casilla('Visible para los usuarios', 'activo', v.activo)}
        <p class="error"></p>
        <button class="btn" type="submit">${nuevo ? 'Agregar video' : 'Guardar cambios'}</button>
      </form>
      ${nuevo ? '' : `<p class="ayuda" style="text-align:center">${nAccesos} usuario(s) han desbloqueado este video.</p>
        <button class="btn peligro" id="borrar">Eliminar video</button>`}`);

    const f = q('#f');
    enlazarImagenes(f);
    const verPrecio = () => {
      const curso = tipoDe(f.tema_id.value) === 'curso';
      q('#precio-video').hidden = curso;
      q('#precio-curso-nota').hidden = !curso;
    };
    f.tema_id.onchange = verPrecio;
    verPrecio();
    // Precio sugerido en vivo según duración, profundidad y valor
    const verSugerido = () => {
      const s = sugerirPrecio({ minutos: decimal(f.minutos.value), profundidad: entero(f.nivel_profundidad.value), valor: entero(f.nivel_valor.value) });
      const p = PROFUNDIDAD[f.nivel_profundidad.value], va = VALOR[f.nivel_valor.value];
      q('#nivel-ayuda').textContent = [p && p[2], va && va[2]].filter(Boolean).join(' · ');
      q('#sugerido').innerHTML = `<span>✨ Precio sugerido: <b>${s.tokens} tokens</b><small>${s.detalle.slice(0, 3).map(CS.esc).join(' · ')}. El asistente además considera el interés del público.</small></span>
        <button type="button" class="btn chico sec" id="usar-sugerido">Usar</button>`;
      q('#usar-sugerido').onclick = () => { f.costo_tokens.value = s.tokens; };
    };
    [f.minutos, f.nivel_profundidad, f.nivel_valor].forEach((x) => { x.addEventListener('input', verSugerido); x.addEventListener('change', verSugerido); });
    verSugerido();
    f.onsubmit = (e) => {
      e.preventDefault();
      CS.enviar(f, async () => {
        const titulo = f.titulo.value.trim();
        if (!titulo) throw new Error('Escribe el título del video.');
        const curso = tipoDe(f.tema_id.value) === 'curso';
        const costo = curso ? 0 : entero(f.costo_tokens.value);
        if (costo == null || costo < 0) throw new Error('El costo debe ser 0 o más tokens.');
        const enlace = f.enlace.value.trim();
        const ref = enlace ? leerEnlaceTelegram(enlace) : null;
        if (enlace && !ref) throw new Error('El enlace de Telegram no es válido. Debe verse como https://t.me/c/123456/78');
        const min = decimal(f.minutos.value);
        const datos = {
          tema_id: f.tema_id.value,
          titulo,
          descripcion: textoONull(f.descripcion.value),
          costo_tokens: costo,
          duracion_seg: min ? Math.round(min * 60) : null,
          gratis_para_nuevos: !curso && f.gratis_para_nuevos.checked,
          nivel_profundidad: entero(f.nivel_profundidad.value),
          nivel_valor: entero(f.nivel_valor.value),
          nivel_minimo: Number(f.nivel_minimo.value) || 0,
          orden: entero(f.orden.value) || 0,
          activo: f.activo.checked,
          miniatura_url: await urlImagen(f, 'miniatura', v.miniatura_url, 'videos')
        };
        let videoId = v.id;
        if (nuevo) videoId = chequear(await CS.sb.from('videos').insert(datos).select('id').single()).id;
        else chequear(await CS.sb.from('videos').update(datos).eq('id', v.id));

        if (ref) {
          const cambio = !tg || tg.enlace !== enlace;
          chequear(await CS.sb.from('videos_telegram').upsert({
            video_id: videoId, enlace, ...ref,
            telegram_file_id: cambio ? null : tg.telegram_file_id,
            tamano_bytes: cambio ? null : tg.tamano_bytes
          }));
        } else if (tg) {
          chequear(await CS.sb.from('videos_telegram').delete().eq('video_id', videoId));
        }
        CS.aviso(nuevo ? 'Video agregado.' : 'Cambios guardados.');
        CS.ir('admin/tema/' + datos.tema_id);
      });
    };
    const borrar = q('#borrar');
    if (borrar) borrar.onclick = async () => {
      if (nAccesos) {
        CS.aviso('Hay usuarios que pagaron este video: no se puede eliminar. Desmarca "Visible" para ocultarlo.', 'error');
        return;
      }
      const ok = await CS.dialogo({ titulo: 'Eliminar video', texto: `Se eliminará "${v.titulo}" de la app (el archivo en Telegram no se toca).`, aceptar: 'Eliminar', peligro: true });
      if (!ok) return;
      try {
        chequear(await CS.sb.from('videos').delete().eq('id', v.id));
        CS.aviso('Video eliminado.');
        CS.ir('admin/tema/' + v.tema_id);
      } catch (e) { CS.aviso(CS.traducirError(e), 'error'); }
    };
  }

  // -------------------------------------------------------------- usuarios
  const NIVELES = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => [String(n), n === 0 ? 'Nivel 0 (inicial)' : n === 7 ? 'Nivel 7 (máximo)' : `Nivel ${n}`]);
  const NIVEL_MINIMO = [['0', 'Todos los niveles'], ...[1, 2, 3, 4, 5, 6, 7].map((n) => [String(n), `Nivel ${n} en adelante`])];
  const ESTADO_ASIG = { asignada: ['Por responder', 'tokens'], enviada: ['Por revisar', 'tokens'], completada: ['Completada', 'gratis'], cancelada: ['Cancelada', 'rechazada'] };

  async function vistaUsuarios() {
    CS.cargando();
    pantalla('Usuarios', `
      <label class="campo"><input id="buscar" type="search" placeholder="Buscar por nombre o correo"></label>
      <div id="resultados"></div>`);
    const caja = q('#resultados');
    const buscar = q('#buscar');
    let t;
    async function cargar() {
      let consulta = CS.sb.from('perfiles').select('id, nombre, correo, saldo_tokens, rol, activo, nivel, pais, creado_en')
        .order('creado_en', { ascending: false }).limit(100);
      const texto = buscar.value.trim().replace(/[%,()]/g, '');
      if (texto) consulta = consulta.or(`nombre.ilike.%${texto}%,correo.ilike.%${texto}%`);
      try {
        const us = chequear(await consulta);
        caja.innerHTML = us.length ? `<div class="menu">${us.map((u) => `
          <div class="menu-item usuario-fila">
            <a class="usuario-link" href="#/admin/usuario/${u.id}">
              <span class="bandera" title="${CS.esc(u.pais ? CS.nombrePais(u.pais) : 'País sin indicar')}">${u.pais ? CS.bandera(u.pais) : '🌐'}</span>
              <span><strong>${CS.esc(u.nombre || u.correo)}${u.rol === 'admin' ? '<span class="etiqueta-admin">Admin</span>' : ''}</strong>
              <small>${CS.esc(u.correo)}</small>
              <small><span class="chip nivel">Nivel ${u.nivel || 0}</span> ${u.pais ? CS.esc(CS.nombrePais(u.pais)) : 'País sin indicar'}${u.activo ? '' : ' · <b class="oculto">Suspendido</b>'}</small></span>
              <span class="saldo"><span class="moneda"></span>${u.saldo_tokens}</span>
            </a>
            ${u.id === CS.estado.perfil.id ? '' : `<a class="btn-msg" href="#/mensajes/${u.id}" aria-label="Escribir a ${CS.esc(u.nombre || u.correo)}">✉️</a>`}
          </div>`).join('')}</div>` : '<div class="vacio"><p>No se encontraron usuarios.</p></div>';
      } catch (e) { caja.innerHTML = `<p class="error">${CS.esc(CS.traducirError(e))}</p>`; }
    }
    buscar.oninput = () => { clearTimeout(t); t = setTimeout(cargar, 300); };
    cargar();
  }

  async function vistaUsuario(id) {
    CS.cargando();
    const [ru, ra, rp, rm, rh, ras, rpr] = await Promise.all([
      CS.sb.from('perfiles').select('*').eq('id', id).maybeSingle(),
      CS.sb.from('accesos').select('video_id, tokens_consumidos, creado_en, videos(titulo, temas(nombre))').eq('usuario_id', id).order('creado_en', { ascending: false }),
      CS.sb.from('progreso').select('video_id, completado, segundos_vistos').eq('usuario_id', id),
      CS.sb.from('movimientos').select('*').eq('usuario_id', id).order('creado_en', { ascending: false }).limit(30),
      CS.sb.from('historial_cuenta').select('*, admin:perfiles!historial_cuenta_admin_id_fkey(nombre, correo)').eq('usuario_id', id).order('creado_en', { ascending: false }).limit(30),
      CS.sb.from('asignaciones_prueba').select('*, evaluacion:evaluaciones(titulo, nivel_objetivo)').eq('usuario_id', id).order('creado_en', { ascending: false }).limit(20),
      CS.sb.from('evaluaciones').select('id, titulo, nivel_objetivo').is('video_id', null).eq('activo', true).order('nivel_objetivo')
    ]);
    const u = chequear(ru), accesos = chequear(ra), progreso = chequear(rp), movs = chequear(rm);
    const historial = chequear(rh), asignaciones = chequear(ras), pruebas = chequear(rpr);
    if (!u) { CS.aviso('Usuario no encontrado.', 'error'); CS.ir('admin/usuarios'); return; }
    const prog = Object.fromEntries(progreso.map((p) => [p.video_id, p]));
    const yo = u.id === CS.estado.perfil.id;
    const etiquetas = { recarga: 'Recarga', consumo: 'Video', bono: 'Bono', ajuste: 'Ajuste' };

    pantalla(u.nombre || u.correo, `
      <div class="tarjeta">
        <div class="fila"><span>Correo</span><span>${CS.esc(u.correo)}</span></div>
        <div class="fila"><span>Registrado</span><span>${CS.fecha(u.creado_en)}</span></div>
        <div class="fila"><span>País</span><span>${u.pais ? CS.bandera(u.pais) + ' ' + CS.esc(CS.nombrePais(u.pais)) : 'Sin indicar'}</span></div>
        <div class="fila"><span>Saldo</span><strong class="saldo-grande" style="font-size:1.4rem">${u.saldo_tokens} tokens</strong></div>
        <div class="acciones-fila">
          <button class="btn" id="asignar">Asignar tokens</button>
          <button class="btn sec" id="ajustar">Corregir saldo</button>
        </div>
        ${yo ? '' : `<a class="btn sec" href="#/mensajes/${u.id}" style="margin-top:10px">✉️ Enviar mensaje</a>`}
      </div>
      ${yo ? '' : `<div class="tarjeta ${u.activo ? '' : 'cuenta-suspendida'}">
        <h3>Cuenta</h3>
        ${u.activo
          ? '<p class="ayuda" style="margin:0 0 10px">Activa. Si la suspendes, la app se cierra de inmediato en su teléfono y no podrá volver a entrar hasta que la reactives.</p>'
          : `<p style="margin:0 0 6px"><b>Suspendida</b> desde ${CS.fecha(u.suspendido_en)}</p>
             ${u.suspendido_motivo ? `<p class="ayuda" style="margin:0 0 10px">Motivo: ${CS.esc(u.suspendido_motivo)}</p>` : ''}`}
        <button class="btn ${u.activo ? 'peligro' : ''}" id="suspender">${u.activo ? 'Suspender cuenta' : 'Reactivar cuenta'}</button>
      </div>`}
      <div class="tarjeta">
        <h3>Nivel</h3>
        <div class="fila"><span>Nivel actual</span><strong class="nivel-grande">${u.nivel || 0} <small>de 7</small></strong></div>
        <div class="acciones-fila">
          <button class="btn sec" id="nivel">Cambiar nivel</button>
          <button class="btn sec" id="prueba" ${u.activo ? '' : 'disabled'}>Asignar prueba</button>
        </div>
        ${asignaciones.length ? `<h4 class="subtitulo">Pruebas de nivel</h4>${asignaciones.map((a) => `
          <div class="fila"><span>${CS.esc(a.evaluacion ? a.evaluacion.titulo : '—')}<br>
            <small style="color:var(--gris)">Sube al nivel ${a.evaluacion ? a.evaluacion.nivel_objetivo : '?'} · ${CS.fecha(a.creado_en)}${a.nota ? ' · ' + CS.esc(a.nota) : ''}</small></span>
            <span style="text-align:right"><span class="precio ${ESTADO_ASIG[a.estado][1]}">${ESTADO_ASIG[a.estado][0]}</span>
            ${a.estado === 'asignada' ? `<br><button class="enlace-btn" data-cancelar="${a.id}">Cancelar</button>` : ''}</span></div>`).join('')}` : ''}
      </div>
      <form class="tarjeta" id="f" novalidate>
        <h3>Permisos</h3>
        ${lista('Rol', 'rol', [['usuario', 'Usuario'], ['admin', 'Administrador']], u.rol)}
        ${yo ? '<p class="ayuda">Esta es tu cuenta: no puedes quitarte el rol de administrador.</p>' : ''}
        <p class="error"></p>
        <button class="btn sec" type="submit">Guardar permisos</button>
      </form>
      ${yo ? '' : `<div class="tarjeta">
        <h3>Salas de conversación</h3>
        <p class="ayuda" style="margin:0 0 10px">${u.chat_bloqueado ? 'Este usuario tiene <b>suspendido</b> el acceso a las salas y chats privados.' : 'Puede entrar a las salas y recibir invitaciones a chat privado.'}</p>
        <button class="btn ${u.chat_bloqueado ? 'sec' : 'peligro'}" id="chat">${u.chat_bloqueado ? 'Devolver acceso al chat' : 'Suspender del chat'}</button>
      </div>`}
      <div class="tarjeta">
        <h3>Videos desbloqueados (${accesos.length})</h3>
        ${accesos.length ? accesos.map((a) => {
          const p = prog[a.video_id];
          return `<div class="fila"><span>${CS.esc(a.videos ? a.videos.titulo : '—')}<br>
            <small style="color:var(--gris)">${CS.esc(a.videos && a.videos.temas ? a.videos.temas.nombre : '')} · ${CS.fecha(a.creado_en)}</small></span>
            <span>${p && p.completado ? '<span class="visto">✓ Visto</span>' : p ? CS.duracion(p.segundos_vistos) || 'Iniciado' : 'Sin ver'}</span></div>`;
        }).join('') : '<p class="ayuda" style="margin:0">Aún no ha desbloqueado videos.</p>'}
      </div>
      <div class="tarjeta">
        <h3>Movimientos de tokens</h3>
        ${movs.length ? movs.map((m) => `<div class="fila">
          <span>${etiquetas[m.tipo] || m.tipo}${m.nota ? ' · ' + CS.esc(m.nota) : ''}<br><small style="color:var(--gris)">${CS.fecha(m.creado_en)} · saldo ${m.saldo_resultante}</small></span>
          <span class="${m.cantidad > 0 ? 'mas' : 'menos'}">${m.cantidad > 0 ? '+' : ''}${m.cantidad}</span></div>`).join('')
          : '<p class="ayuda" style="margin:0">Sin movimientos.</p>'}
      </div>
      ${historial.length ? `<div class="tarjeta">
        <h3>Historial de la cuenta</h3>
        ${historial.map((h) => `<div class="fila"><span>${h.tipo === 'nivel' ? `Nivel ${h.nivel_anterior} → ${h.nivel_nuevo}` : h.tipo === 'suspendida' ? '⛔ Suspendida' : '✅ Reactivada'}
          ${h.motivo ? `<br><small>${CS.esc(h.motivo)}</small>` : ''}</span>
          <small style="color:var(--gris);text-align:right">${CS.fecha(h.creado_en)}${h.admin ? '<br>' + CS.esc(h.admin.nombre || h.admin.correo) : ''}</small></div>`).join('')}
      </div>` : ''}`);

    const bSusp = q('#suspender');
    if (bSusp) bSusp.onclick = async () => {
      const suspender = u.activo;
      if (suspender && u.rol === 'admin') { CS.aviso('Primero quítale el rol de administrador.', 'error'); return; }
      const fd = await CS.dialogo({
        titulo: suspender ? 'Suspender cuenta' : 'Reactivar cuenta',
        texto: suspender
          ? `${u.nombre || u.correo} saldrá de la app en este momento y no podrá entrar hasta que la reactives. Conserva sus tokens, videos y nivel.`
          : `${u.nombre || u.correo} podrá volver a entrar con su correo y contraseña. Le avisaremos.`,
        campos: area(suspender ? 'Motivo (lo verá el usuario)' : 'Mensaje para el usuario (opcional)', 'motivo', '', `rows="3" maxlength="500" ${suspender ? 'required' : ''}`),
        aceptar: suspender ? 'Suspender' : 'Reactivar', peligro: suspender
      });
      if (!fd) return;
      const motivo = textoONull(fd.get('motivo'));
      if (suspender && !motivo) { CS.aviso('Indica el motivo de la suspensión.', 'error'); return; }
      const { error } = await CS.sb.rpc('admin_suspender_usuario', { p_usuario: u.id, p_suspender: suspender, p_motivo: motivo });
      if (error) { CS.aviso(CS.traducirError(error), 'error'); return; }
      CS.aviso(suspender ? 'Cuenta suspendida: su sesión se cerró.' : 'Cuenta reactivada.');
      vistaUsuario(u.id);
    };

    q('#nivel').onclick = async () => {
      const fd = await CS.dialogo({
        titulo: 'Cambiar nivel',
        texto: `Nivel actual de ${u.nombre || u.correo}: ${u.nivel || 0}. Los contenidos con nivel mínimo se abren a partir del nivel indicado.`,
        campos: lista('Nuevo nivel', 'nivel', NIVELES, String(u.nivel || 0)) +
          campo('Motivo (opcional)', 'motivo', '', 'text', 'maxlength="300" placeholder="Ej: constancia y participación"'),
        aceptar: 'Guardar nivel'
      });
      if (!fd) return;
      const n = Number(fd.get('nivel'));
      if (n === (u.nivel || 0)) return;
      const { error } = await CS.sb.rpc('admin_asignar_nivel', { p_usuario: u.id, p_nivel: n, p_motivo: textoONull(fd.get('motivo')) });
      if (error) { CS.aviso(CS.traducirError(error), 'error'); return; }
      CS.aviso(`Nivel actualizado a ${n}.`);
      if (yo) await CS.recargarPerfil();
      vistaUsuario(u.id);
    };

    q('#prueba').onclick = async () => {
      if (!pruebas.length) {
        const ir = await CS.dialogo({ titulo: 'No hay pruebas', texto: 'Primero crea una prueba de nivel con sus preguntas.', aceptar: 'Crear prueba' });
        if (ir) CS.ir('admin/prueba/nueva');
        return;
      }
      const fd = await CS.dialogo({
        titulo: 'Asignar prueba de nivel',
        texto: 'El usuario la verá en su perfil. Si la apruebas al revisarla, sube al nivel de la prueba.',
        campos: lista('Prueba', 'prueba', pruebas.map((p) => [p.id, `${p.titulo} (sube a nivel ${p.nivel_objetivo})`]), pruebas[0].id) +
          campo('Nota para el usuario (opcional)', 'nota', '', 'text', 'maxlength="300"'),
        aceptar: 'Asignar'
      });
      if (!fd) return;
      const { error } = await CS.sb.rpc('admin_asignar_prueba', { p_evaluacion: fd.get('prueba'), p_usuario: u.id, p_nota: textoONull(fd.get('nota')) });
      if (error) { CS.aviso(CS.traducirError(error), 'error'); return; }
      CS.aviso('Prueba asignada. Le avisamos al usuario.');
      vistaUsuario(u.id);
    };

    document.querySelectorAll('[data-cancelar]').forEach((b) => {
      b.onclick = async () => {
        const ok = await CS.dialogo({ titulo: 'Cancelar prueba', texto: 'El usuario ya no podrá responderla.', aceptar: 'Cancelar prueba', peligro: true });
        if (!ok) return;
        const { error } = await CS.sb.rpc('admin_cancelar_prueba', { p_asignacion: b.dataset.cancelar });
        if (error) { CS.aviso(CS.traducirError(error), 'error'); return; }
        CS.aviso('Prueba cancelada.');
        vistaUsuario(u.id);
      };
    });

    const bChat = q('#chat');
    if (bChat) bChat.onclick = async () => {
      const bloquear = !u.chat_bloqueado;
      const ok = await CS.dialogo({
        titulo: bloquear ? 'Suspender del chat' : 'Devolver acceso al chat',
        texto: bloquear ? 'Saldrá de todas las salas, se cerrarán sus chats privados y no podrá volver a entrar hasta que le devuelvas el acceso.' : 'Podrá volver a entrar a las salas.',
        aceptar: bloquear ? 'Suspender' : 'Devolver acceso', peligro: bloquear
      });
      if (!ok) return;
      const { error } = await CS.sb.rpc('admin_bloquear_chat', { p_bloquear: bloquear, p_usuario: u.id });
      if (error) { CS.aviso(CS.traducirError(error), 'error'); return; }
      CS.aviso(bloquear ? 'Usuario suspendido del chat.' : 'Acceso al chat devuelto.');
      vistaUsuario(u.id);
    };

    q('#asignar').onclick = async () => {
      const cfg = chequear(await CS.sb.from('configuracion').select('moneda_base').eq('id', 1).maybeSingle()) || {};
      const espera = CS.dialogo({
        titulo: 'Asignar tokens',
        texto: `A ${u.nombre || u.correo}. Queda registrado en el control de ingresos con su concepto.`,
        campos: lista('Concepto', 'concepto', Object.entries(CONCEPTOS).filter(([k]) => k !== 'bienvenida'), 'gratuita') +
          campo('Tokens', 'tokens', '', 'number', 'min="1" inputmode="numeric" required') +
          `<div class="dos-col solo-pago" hidden>
            ${campo('Monto cobrado', 'monto', '', 'number', 'step="0.01" min="0.01" inputmode="decimal"')}
            ${campo('Moneda', 'moneda', cfg.moneda_base || 'VES', 'text', 'maxlength="10"')}
          </div>` +
          campo('Nota (opcional)', 'nota', '', 'text', 'placeholder="Ej: usuario de prueba"'),
        aceptar: 'Asignar'
      });
      // Mostrar monto y moneda solo cuando el concepto es un pago
      const sel = document.querySelector('.dialogo select[name=concepto]');
      const pago = document.querySelector('.dialogo .solo-pago');
      sel.onchange = () => { pago.hidden = !PAGOS.includes(sel.value); };
      const fd = await espera;
      if (!fd) return;
      const tokens = entero(fd.get('tokens'));
      const concepto = fd.get('concepto');
      const esPago = PAGOS.includes(concepto);
      const monto = esPago ? decimal(fd.get('monto')) : 0;
      if (!tokens || tokens <= 0) { CS.aviso('Indica una cantidad de tokens mayor a 0.', 'error'); return; }
      if (esPago && (!monto || monto <= 0)) { CS.aviso('Indica el monto cobrado.', 'error'); return; }
      try {
        chequear(await CS.sb.rpc('asignar_tokens', {
          p_usuario: u.id, p_tokens: tokens, p_concepto: concepto, p_nota: textoONull(fd.get('nota')),
          p_monto: monto, p_moneda: esPago ? String(fd.get('moneda') || '').trim().toUpperCase() : null
        }));
        CS.aviso(`Se asignaron ${tokens} tokens (${CONCEPTOS[concepto]}).`);
        if (yo) await CS.recargarPerfil();
        vistaUsuario(u.id);
      } catch (e) { CS.aviso(CS.traducirError(e), 'error'); }
    };

    q('#ajustar').onclick = async () => {
      const fd = await CS.dialogo({
        titulo: 'Corregir saldo',
        texto: `Saldo actual: ${u.saldo_tokens}. Solo para corregir errores: no cuenta como ingreso. Usa un número negativo para restar.`,
        campos: campo('Cantidad', 'cantidad', '', 'number', 'inputmode="numeric" required placeholder="Ej: 10 o -5"') +
          campo('Motivo', 'nota', '', 'text', 'required placeholder="Ej: bono por promoción"'),
        aceptar: 'Aplicar'
      });
      if (!fd) return;
      const n = entero(fd.get('cantidad'));
      if (!n) { CS.aviso('Indica una cantidad distinta de 0.', 'error'); return; }
      if (u.saldo_tokens + n < 0) { CS.aviso('El saldo no puede quedar negativo.', 'error'); return; }
      try {
        chequear(await CS.sb.rpc('ajustar_tokens', { p_usuario: u.id, p_cantidad: n, p_nota: textoONull(fd.get('nota')) || 'Ajuste del administrador' }));
        CS.aviso('Saldo actualizado.');
        if (yo) await CS.recargarPerfil();
        vistaUsuario(u.id);
      } catch (e) { CS.aviso(CS.traducirError(e), 'error'); }
    };
    const f = q('#f');
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (f.rol.value !== u.rol) {
        const hacerAdmin = f.rol.value === 'admin';
        const ok = await CS.dialogo({
          titulo: hacerAdmin ? 'Nombrar administrador' : 'Quitar administrador',
          texto: hacerAdmin
            ? `${u.nombre || u.correo} podrá validar pagos, asignar tokens, ver ingresos, gestionar temas, videos y precios, y nombrar a otros administradores.`
            : `${u.nombre || u.correo} dejará de tener acceso al panel de administrador.`,
          aceptar: hacerAdmin ? 'Sí, nombrar' : 'Sí, quitar', peligro: !hacerAdmin
        });
        if (!ok) { f.rol.value = u.rol; return; }
      }
      CS.enviar(f, async () => {
        chequear(await CS.sb.rpc('admin_actualizar_usuario', { p_usuario: u.id, p_rol: f.rol.value, p_activo: u.activo }));
        CS.aviso('Permisos guardados.');
        vistaUsuario(u.id);
      });
    };
  }

  // --------------------------------------------------------------- precios
  async function vistaPrecios() {
    CS.cargando();
    const [rt, rp, rr, rc] = await Promise.all([
      CS.sb.from('tabulador').select('*').eq('activo', true).order('moneda'),
      CS.sb.from('paquetes').select('*').order('orden').order('creado_en'),
      CS.sb.from('promociones').select('*').order('creado_en', { ascending: false }),
      CS.sb.from('configuracion').select('moneda_base').eq('id', 1).maybeSingle()
    ]);
    const tab = chequear(rt), paq = chequear(rp), promos = chequear(rr), cfg = chequear(rc) || {};
    const vigente = (p) => p.activo && (!p.inicia_en || new Date(p.inicia_en) <= new Date()) && (!p.termina_en || new Date(p.termina_en) >= new Date());

    pantalla('Tokens y precios', `
      <div class="tarjeta">
        <h3>Tabulador: precio de 1 token</h3>
        ${tab.length ? tab.map((t) => `<div class="fila"><span>${CS.esc(t.moneda)}</span><strong>${dinero(t.precio_por_token, t.moneda)}</strong></div>`).join('')
          : '<p class="ayuda" style="margin:0 0 10px">Aún no hay precios definidos.</p>'}
        <form id="ft" class="dos-col" novalidate style="margin-top:12px;align-items:end">
          ${campo('Moneda', 'moneda', cfg.moneda_base || 'VES', 'text', 'maxlength="10" required')}
          ${campo('Precio por token', 'precio', '', 'number', 'step="0.01" min="0.01" inputmode="decimal" required')}
          <p class="error" style="grid-column:1/-1"></p>
          <button class="btn sec" type="submit" style="grid-column:1/-1">Guardar precio</button>
        </form>
        <p class="ayuda" style="margin:8px 0 0">Si la moneda ya tiene precio, se reemplaza.</p>
      </div>

      <a class="menu-item asistente-link" href="#/admin/asistente">
        <span><strong>✨ Asistente de precios</strong><small>Precio sugerido por video, cuánto rinde una recarga y paquetes recomendados</small></span>
        <span class="flecha">›</span></a>

      <div class="seccion-titulo"><h3>Paquetes</h3><a class="btn chico" href="#/admin/paquete/nuevo">+ Nuevo</a></div>
      ${paq.length ? `<div class="menu">${paq.map((p) => `
        <a class="menu-item" href="#/admin/paquete/${p.id}">
          <span><strong>${CS.esc(p.nombre)}${p.etiqueta ? ` <span class="chip">${CS.esc(p.etiqueta)}</span>` : ''}</strong>
          <small>${p.tokens} tokens${p.tokens_bono ? ` + ${p.tokens_bono} de regalo` : ''} · ${dinero(p.precio, p.moneda)}${p.activo ? '' : ' · <b class="oculto">Oculto</b>'}</small></span>
          <span class="flecha">›</span></a>`).join('')}</div>` : '<div class="vacio" style="padding:16px"><p>Sin paquetes.</p></div>'}

      <div class="seccion-titulo"><h3>Promociones y descuentos</h3><a class="btn chico" href="#/admin/promocion/nuevo">+ Nueva</a></div>
      ${promos.length ? `<div class="menu">${promos.map((p) => `
        <a class="menu-item" href="#/admin/promocion/${p.id}">
          <span><strong>${CS.esc(p.nombre)}</strong>
          <small>${p.tipo === 'descuento_pct' ? `${p.valor}% de descuento` : `${p.valor} tokens extra`}${p.codigo ? ` · código ${CS.esc(p.codigo)}` : ''}${p.solo_nuevos ? ' · solo nuevos' : ''} · ${vigente(p) ? '<b class="activa">Vigente</b>' : '<b class="oculto">No vigente</b>'}</small></span>
          <span class="flecha">›</span></a>`).join('')}</div>` : '<div class="vacio" style="padding:16px"><p>Sin promociones.</p></div>'}`);

    const ft = q('#ft');
    ft.onsubmit = (e) => {
      e.preventDefault();
      CS.enviar(ft, async () => {
        const moneda = ft.moneda.value.trim().toUpperCase();
        const precio = decimal(ft.precio.value);
        if (!moneda) throw new Error('Indica la moneda.');
        if (!precio || precio <= 0) throw new Error('Indica un precio mayor a 0.');
        chequear(await CS.sb.from('tabulador').update({ activo: false }).eq('moneda', moneda).eq('activo', true));
        chequear(await CS.sb.from('tabulador').insert({ moneda, precio_por_token: precio }));
        CS.aviso('Precio guardado.');
        vistaPrecios();
      });
    };
  }

  // ------------------------------------------------- asistente de precios
  async function vistaAsistente() {
    CS.cargando();
    const [re, rt, rp, rc] = await Promise.all([
      CS.sb.rpc('admin_estadisticas_videos'),
      CS.sb.from('tabulador').select('*').eq('activo', true),
      CS.sb.from('paquetes').select('*').eq('activo', true).order('orden').order('precio'),
      CS.sb.from('configuracion').select('moneda_base').eq('id', 1).maybeSingle()
    ]);
    const videos = chequear(re), tab = chequear(rt), paq = chequear(rp), cfg = chequear(rc) || {};
    const base = cfg.moneda_base || 'VES';
    const tasa = (m) => { const t = tab.find((x) => x.moneda === m); return t ? Number(t.precio_por_token) : null; };
    const usd = tasa('USD') || tasa('USDT');
    const activos = videos.filter((v) => v.activo);
    const med = mediana(activos.filter((v) => v.tipo !== 'curso').map((v) => v.desbloqueos_30d));
    const sug = Object.fromEntries(videos.map((v) => [v.id, sugerirPrecio({
      minutos: v.duracion_seg ? v.duracion_seg / 60 : null, profundidad: v.nivel_profundidad, valor: v.nivel_valor,
      d30: v.desbloqueos_30d, mediana: med })]));

    // ¿Cuánto rinde hoy una recarga?
    const pagados = activos.filter((v) => v.tipo !== 'curso' && v.costo_tokens > 0);
    const promActual = pagados.length ? pagados.reduce((a, v) => a + v.costo_tokens, 0) / pagados.length : 0;
    const promSug = pagados.length ? pagados.reduce((a, v) => a + sug[v.id].tokens, 0) / pagados.length : 0;
    const ancla = paq.find((p) => p.etiqueta) || paq[Math.floor(paq.length / 2)] || null;
    const tokensAncla = ancla ? ancla.tokens + ancla.tokens_bono : 120;
    const rinde = (prom) => (prom ? Math.floor(tokensAncla / prom) : 0);
    const estadoRinde = (n) => (!n ? '' : n < META_VIDEOS[0] ? 'bajo' : n > META_VIDEOS[1] * 1.6 ? 'alto' : 'bien');
    const textoRinde = { bajo: 'Rinde poco: el usuario sentirá que los tokens se agotan rápido.', alto: 'Rinde mucho: podrías estar cobrando por debajo del valor del contenido.', bien: 'Buen equilibrio.' };

    // Agrupar por tema / taller / curso
    const grupos = [];
    videos.forEach((v) => {
      let g = grupos.find((x) => x.id === v.tema_id);
      if (!g) { g = { id: v.tema_id, nombre: v.tema, tipo: v.tipo, videos: [] }; grupos.push(g); }
      g.videos.push(v);
    });
    const cursos = grupos.filter((g) => g.tipo === 'curso');
    const temasCursos = cursos.length
      ? chequear(await CS.sb.from('temas').select('id, costo_tokens').in('id', cursos.map((g) => g.id))) : [];
    const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

    const filaVideo = (v) => {
      const s = sug[v.id];
      const curso = v.tipo === 'curso';
      const igual = curso || v.costo_tokens === s.tokens || v.costo_tokens === 0;
      return `<div class="sug-video">
        <div class="sug-cab"><a href="#/admin/video/${v.id}"><strong>${CS.esc(v.titulo)}</strong></a>
          ${curso ? `<span class="chip">Sugerido ${s.tokens}</span>` : `<span class="precio ${igual ? 'gratis' : 'tokens'}">${v.costo_tokens === 0 ? 'Gratis' : `${v.costo_tokens} tokens`}</span>`}</div>
        <small>${v.desbloqueos_30d} desbloqueos en 30 días · ${v.reproducciones} reproducciones · ${pct(v.completados, v.reproducciones)}% lo terminan
          ${!v.nivel_profundidad || !v.nivel_valor ? ' · <b class="oculto">Falta indicar nivel</b>' : ''}</small>
        <details><summary>¿Por qué ${s.tokens} tokens?</summary><ul>${s.detalle.map((d) => `<li>${CS.esc(d)}</li>`).join('')}</ul></details>
        ${!curso && v.costo_tokens !== 0 && v.costo_tokens !== s.tokens
          ? `<button class="btn chico sec" data-aplicar="${v.id}" data-tokens="${s.tokens}">Usar ${s.tokens} tokens</button>` : ''}
        ${!curso && v.costo_tokens === 0 ? `<small class="ayuda">Gratis a propósito. Si quieres cobrarlo: ${s.tokens} tokens.</small>` : ''}
      </div>`;
    };

    const ideales = tasa(base) ? PAQUETES_IDEALES.map((p) => ({ ...p, precio: precioBonito(p.tokens * tasa(base)), moneda: base })) : [];

    pantalla('Asistente de precios', `
      <div class="tarjeta">
        <h3>Valor del token</h3>
        ${tasa(base) ? `<div class="fila"><span>1 token</span><strong>${dinero(tasa(base), base)}</strong></div>` : `<div class="aviso">Primero define el precio de 1 token en ${CS.esc(base)} en <a href="#/admin/precios">Tokens y precios</a>.</div>`}
        ${usd ? `<div class="fila"><span>Equivale a</span><strong>${dinero(usd, tasa('USD') ? 'USD' : 'USDT')}</strong></div>` : ''}
        <p class="ayuda" style="margin:8px 0 0">Recomendado: <b>1 token ≈ 0,10 USD</b> (10 tokens = 1 USD). Es fácil de calcular para el usuario y permite precios de 1 a 15 tokens por video.
          ${usd && (usd < 0.07 || usd > 0.15) ? `<br><b class="oculto">Tu token vale ${dinero(usd, 'USD')}: considera acercarlo a 0,10.</b>` : ''}</p>
      </div>

      <div class="tarjeta">
        <h3>¿Cuánto rinde una recarga?</h3>
        <p class="ayuda" style="margin:0 0 8px">Con ${ancla ? `el paquete <b>${CS.esc(ancla.nombre)}</b>` : 'un paquete de referencia'} (${tokensAncla} tokens). Meta: ${META_VIDEOS[0]}–${META_VIDEOS[1]} videos al mes, cerca de uno por día.</p>
        <div class="fila"><span>Con tus precios actuales<br><small style="color:var(--gris)">promedio ${promActual ? promActual.toFixed(1) : '—'} tokens por video</small></span><strong>${rinde(promActual) ? `≈ ${rinde(promActual)} videos` : '—'}</strong></div>
        <div class="fila"><span>Con los precios sugeridos<br><small style="color:var(--gris)">promedio ${promSug ? promSug.toFixed(1) : '—'} tokens por video</small></span><strong>${rinde(promSug) ? `≈ ${rinde(promSug)} videos` : '—'}</strong></div>
        ${estadoRinde(rinde(promActual)) ? `<p class="rinde ${estadoRinde(rinde(promActual))}">${textoRinde[estadoRinde(rinde(promActual))]}</p>` : ''}
      </div>

      <div class="tarjeta">
        <h3>Paquetes recomendados</h3>
        <p class="ayuda" style="margin:0 0 10px">Escalera de regalos: mientras más compra, más tokens recibe por su dinero. El paquete del medio se marca como "Más elegido" para guiar la decisión.</p>
        ${ideales.length ? `<div class="tabla-paq">${ideales.map((p) => `
          <div class="fila"><span><strong>${p.nombre}</strong>${p.etiqueta ? ` <span class="chip">${p.etiqueta}</span>` : ''}<br>
            <small style="color:var(--gris)">${p.tokens}${p.tokens_bono ? ` + ${p.tokens_bono} de regalo` : ''} tokens · ≈ ${Math.floor((p.tokens + p.tokens_bono) / (promSug || promActual || 4))} videos</small></span>
            <strong>${dinero(p.precio, p.moneda)}</strong></div>`).join('')}</div>
          <button class="btn" id="crear-paquetes" style="margin-top:12px">Crear estos paquetes</button>`
          : '<p class="ayuda" style="margin:0">Se calculan cuando el token tenga precio en la moneda principal.</p>'}
      </div>

      <div class="seccion-titulo"><h3>Precio sugerido por video</h3>
        ${videos.some((v) => v.tipo !== 'curso' && v.costo_tokens > 0 && v.costo_tokens !== sug[v.id].tokens) ? '<button class="btn chico" id="aplicar-todos">Aplicar todos</button>' : ''}</div>
      <p class="ayuda" style="margin:0 0 10px">Indica en cada video su <b>profundidad</b> y su <b>valor</b> (al editarlo) para afinar la sugerencia. Los videos gratis no se tocan.</p>
      ${grupos.length ? grupos.map((g) => {
        const tc = temasCursos.find((t) => t.id === g.id);
        const sugCurso = g.tipo === 'curso' ? precioCurso(g.videos.filter((v) => v.activo).reduce((a, v) => a + sug[v.id].tokens, 0)) : 0;
        return `<div class="tarjeta">
          <h3>${CS.esc(g.nombre)} <span class="chip">${TIPOS_ESTUDIO[g.tipo][0]}</span></h3>
          ${g.tipo === 'curso' ? `<div class="fila"><span>Precio del curso<br><small style="color:var(--gris)">25% menos que la suma de sus videos</small></span>
            <span><strong>${tc && tc.costo_tokens != null ? tc.costo_tokens : '—'}</strong> → sugerido <strong>${sugCurso}</strong></span></div>
            ${tc && tc.costo_tokens !== sugCurso ? `<button class="btn chico sec" data-curso="${g.id}" data-tokens="${sugCurso}" style="margin-bottom:8px">Usar ${sugCurso} tokens</button>` : ''}` : ''}
          ${g.videos.map(filaVideo).join('')}
        </div>`;
      }).join('') : '<div class="vacio"><p>Aún no hay videos.</p></div>'}

      <details class="tarjeta guia">
        <summary><strong>📘 Buenas prácticas de precios</strong></summary>
        <ul>
          <li><b>Primer video gratis</b> en cada tema o curso: deja probar antes de pagar.</li>
          <li><b>Precios cortos y redondos</b> (1, 2, 3, 5, 8, 10…): el usuario compara fácil. Evita pasar de 15 tokens por video.</li>
          <li><b>El paquete más vendido debe alcanzar para 25–35 videos</b>: así siente que su recarga rinde todo el mes.</li>
          <li><b>Regalos crecientes</b> en paquetes grandes (20 %, 30 %, 50 %): suben el ticket promedio sin bajar el precio base.</li>
          <li><b>Cursos con descuento</b> frente a comprar sus videos por separado (20–30 %): premia el compromiso.</li>
          <li><b>Usa la demanda con cuidado</b>: sube como máximo 15 % lo más visto y baja lo poco visto para invitar a probarlo.</li>
          <li><b>Cambia precios pocas veces</b> y anúncialo: los cambios frecuentes generan desconfianza.</li>
          <li><b>Promociones con fecha</b> (ej. fin de semana con 20 % extra) y tokens de bienvenida para nuevos usuarios.</li>
          <li><b>Revisa la rentabilidad</b>: con el token a 0,10 USD y bonos de hasta 50 %, el ingreso efectivo mínimo es ≈ 0,067 USD por token. Los tokens que no se gastan también son ingreso.</li>
        </ul>
      </details>`);

    const aplicarVideo = (id, tokens) => CS.sb.from('videos').update({ costo_tokens: tokens }).eq('id', id);
    CS.$app.querySelectorAll('[data-aplicar]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        try { chequear(await aplicarVideo(b.dataset.aplicar, Number(b.dataset.tokens))); CS.aviso('Precio actualizado.'); vistaAsistente(); }
        catch (e) { b.disabled = false; CS.aviso(CS.traducirError(e), 'error'); }
      };
    });
    CS.$app.querySelectorAll('[data-curso]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        try { chequear(await CS.sb.from('temas').update({ costo_tokens: Number(b.dataset.tokens) }).eq('id', b.dataset.curso)); CS.aviso('Precio del curso actualizado.'); vistaAsistente(); }
        catch (e) { b.disabled = false; CS.aviso(CS.traducirError(e), 'error'); }
      };
    });
    const todos = q('#aplicar-todos');
    if (todos) todos.onclick = async () => {
      const cambios = videos.filter((v) => v.tipo !== 'curso' && v.costo_tokens > 0 && v.costo_tokens !== sug[v.id].tokens);
      const ok = await CS.dialogo({ titulo: 'Aplicar precios sugeridos', texto: `Se cambiará el precio de ${cambios.length} video(s). Los videos gratis y los de cursos no se tocan. Lo que ya pagaron los usuarios no cambia.`, aceptar: 'Aplicar' });
      if (!ok) return;
      try {
        for (const v of cambios) chequear(await aplicarVideo(v.id, sug[v.id].tokens));
        CS.aviso('Precios actualizados.');
        vistaAsistente();
      } catch (e) { CS.aviso(CS.traducirError(e), 'error'); }
    };
    const crear = q('#crear-paquetes');
    if (crear) crear.onclick = async () => {
      const datos = await CS.dialogo({
        titulo: 'Crear paquetes recomendados',
        texto: `Se crearán ${ideales.length} paquetes en ${base}. Luego puedes editarlos en Tokens y precios.`,
        aceptar: 'Crear',
        campos: paq.length ? casilla(`Ocultar los ${paq.length} paquete(s) actuales`, 'ocultar', true, 'No se borran: siguen en el historial de recargas.') : ''
      });
      if (!datos) return;
      try {
        if (paq.length && datos.get && datos.get('ocultar')) chequear(await CS.sb.from('paquetes').update({ activo: false }).in('id', paq.map((p) => p.id)));
        chequear(await CS.sb.from('paquetes').insert(ideales.map((p, i) => ({ ...p, orden: (i + 1) * 10, activo: true }))));
        CS.aviso('Paquetes creados.');
        CS.ir('admin/precios');
      } catch (e) { CS.aviso(CS.traducirError(e), 'error'); }
    };
  }

  async function vistaPaquete(id) {
    CS.cargando();
    const nuevo = id === 'nuevo';
    const cfg = chequear(await CS.sb.from('configuracion').select('moneda_base').eq('id', 1).maybeSingle()) || {};
    let p = { nombre: '', descripcion: '', tokens: '', tokens_bono: 0, precio: '', moneda: cfg.moneda_base || 'VES', etiqueta: '', orden: 0, activo: true };
    if (!nuevo) {
      p = chequear(await CS.sb.from('paquetes').select('*').eq('id', id).maybeSingle());
      if (!p) { CS.aviso('Paquete no encontrado.', 'error'); CS.ir('admin/precios'); return; }
    }
    pantalla(nuevo ? 'Nuevo paquete' : 'Editar paquete', `
      <form class="tarjeta" id="f" novalidate>
        ${campo('Nombre', 'nombre', p.nombre, 'text', 'required placeholder="Ej: Paquete Básico"')}
        ${area('Descripción (opcional)', 'descripcion', p.descripcion)}
        <div class="dos-col">
          ${campo('Tokens', 'tokens', p.tokens, 'number', 'min="1" inputmode="numeric" required')}
          ${campo('Tokens de regalo', 'tokens_bono', p.tokens_bono, 'number', 'min="0" inputmode="numeric"')}
          ${campo('Precio', 'precio', p.precio, 'number', 'step="0.01" min="0" inputmode="decimal" required')}
          ${campo('Moneda', 'moneda', p.moneda, 'text', 'maxlength="10" required')}
        </div>
        ${campo('Etiqueta destacada (opcional)', 'etiqueta', p.etiqueta, 'text', 'maxlength="20" placeholder="Ej: Más elegido, Mejor valor"')}
        <p class="ayuda">Se muestra como cinta sobre el paquete. El primero con etiqueta queda preseleccionado al recargar.</p>
        ${campo('Orden', 'orden', p.orden, 'number', 'inputmode="numeric"')}
        ${casilla('Visible para los usuarios', 'activo', p.activo)}
        <p class="error"></p>
        <button class="btn" type="submit">${nuevo ? 'Crear paquete' : 'Guardar cambios'}</button>
      </form>
      ${nuevo ? '' : '<button class="btn peligro" id="borrar">Eliminar paquete</button>'}`);
    const f = q('#f');
    f.onsubmit = (e) => {
      e.preventDefault();
      CS.enviar(f, async () => {
        const datos = {
          nombre: f.nombre.value.trim(),
          descripcion: textoONull(f.descripcion.value),
          tokens: entero(f.tokens.value),
          tokens_bono: entero(f.tokens_bono.value) || 0,
          precio: decimal(f.precio.value),
          moneda: f.moneda.value.trim().toUpperCase(),
          etiqueta: textoONull(f.etiqueta.value),
          orden: entero(f.orden.value) || 0,
          activo: f.activo.checked
        };
        if (!datos.nombre) throw new Error('Escribe el nombre del paquete.');
        if (!datos.tokens || datos.tokens <= 0) throw new Error('Los tokens deben ser mayores a 0.');
        if (datos.precio == null || datos.precio < 0) throw new Error('Indica el precio.');
        if (!datos.moneda) throw new Error('Indica la moneda.');
        if (nuevo) chequear(await CS.sb.from('paquetes').insert(datos));
        else chequear(await CS.sb.from('paquetes').update(datos).eq('id', p.id));
        CS.aviso('Paquete guardado.');
        CS.ir('admin/precios');
      });
    };
    const borrar = q('#borrar');
    if (borrar) borrar.onclick = async () => {
      const ok = await CS.dialogo({ titulo: 'Eliminar paquete', texto: `Se eliminará "${p.nombre}".`, aceptar: 'Eliminar', peligro: true });
      if (!ok) return;
      const r = await CS.sb.from('paquetes').delete().eq('id', p.id);
      if (r.error) { CS.aviso('Este paquete ya se usó en recargas: desmarca "Visible" para ocultarlo.', 'error'); return; }
      CS.aviso('Paquete eliminado.');
      CS.ir('admin/precios');
    };
  }

  const aFechaLocal = (iso) => (iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10) : '');

  async function vistaPromocion(id) {
    CS.cargando();
    const nuevo = id === 'nuevo';
    let p = { nombre: '', descripcion: '', tipo: 'descuento_pct', valor: '', codigo: '', solo_nuevos: false, inicia_en: null, termina_en: null, activo: true };
    if (!nuevo) {
      p = chequear(await CS.sb.from('promociones').select('*').eq('id', id).maybeSingle());
      if (!p) { CS.aviso('Promoción no encontrada.', 'error'); CS.ir('admin/precios'); return; }
    }
    pantalla(nuevo ? 'Nueva promoción' : 'Editar promoción', `
      <form class="tarjeta" id="f" novalidate>
        ${campo('Nombre', 'nombre', p.nombre, 'text', 'required placeholder="Ej: Bienvenida diciembre"')}
        ${area('Descripción (opcional)', 'descripcion', p.descripcion)}
        <div class="dos-col">
          ${lista('Tipo', 'tipo', [['descuento_pct', 'Descuento (%)'], ['tokens_extra', 'Tokens extra']], p.tipo)}
          ${campo('Valor', 'valor', p.valor, 'number', 'step="0.01" min="0.01" inputmode="decimal" required')}
        </div>
        ${campo('Código (opcional)', 'codigo', p.codigo, 'text', 'maxlength="30" placeholder="Ej: NAVIDAD"')}
        <p class="ayuda">Sin código, la promoción se muestra a todos. Con código, solo la obtiene quien lo escriba.</p>
        <div class="dos-col">
          ${campo('Desde', 'inicia_en', aFechaLocal(p.inicia_en), 'date')}
          ${campo('Hasta', 'termina_en', aFechaLocal(p.termina_en), 'date')}
        </div>
        ${casilla('Solo para usuarios nuevos', 'solo_nuevos', p.solo_nuevos)}
        ${casilla('Activa', 'activo', p.activo)}
        <p class="error"></p>
        <button class="btn" type="submit">${nuevo ? 'Crear promoción' : 'Guardar cambios'}</button>
      </form>
      ${nuevo ? '' : '<button class="btn peligro" id="borrar">Eliminar promoción</button>'}`);
    const f = q('#f');
    f.onsubmit = (e) => {
      e.preventDefault();
      CS.enviar(f, async () => {
        const datos = {
          nombre: f.nombre.value.trim(),
          descripcion: textoONull(f.descripcion.value),
          tipo: f.tipo.value,
          valor: decimal(f.valor.value),
          codigo: textoONull(f.codigo.value) ? f.codigo.value.trim().toUpperCase() : null,
          solo_nuevos: f.solo_nuevos.checked,
          inicia_en: f.inicia_en.value ? new Date(f.inicia_en.value + 'T00:00:00').toISOString() : null,
          termina_en: f.termina_en.value ? new Date(f.termina_en.value + 'T23:59:59').toISOString() : null,
          activo: f.activo.checked
        };
        if (!datos.nombre) throw new Error('Escribe el nombre de la promoción.');
        if (!datos.valor || datos.valor <= 0) throw new Error('El valor debe ser mayor a 0.');
        if (datos.tipo === 'descuento_pct' && datos.valor > 100) throw new Error('El descuento no puede pasar de 100%.');
        if (datos.inicia_en && datos.termina_en && datos.inicia_en > datos.termina_en) throw new Error('La fecha "Hasta" debe ser posterior a "Desde".');
        const r = nuevo ? await CS.sb.from('promociones').insert(datos) : await CS.sb.from('promociones').update(datos).eq('id', p.id);
        if (r.error && /duplicate|unique/i.test(r.error.message)) throw new Error('Ya existe otra promoción con ese código.');
        chequear(r);
        CS.aviso('Promoción guardada.');
        CS.ir('admin/precios');
      });
    };
    const borrar = q('#borrar');
    if (borrar) borrar.onclick = async () => {
      const ok = await CS.dialogo({ titulo: 'Eliminar promoción', texto: `Se eliminará "${p.nombre}".`, aceptar: 'Eliminar', peligro: true });
      if (!ok) return;
      const r = await CS.sb.from('promociones').delete().eq('id', p.id);
      if (r.error) { CS.aviso('Esta promoción ya se usó en recargas: desmarca "Activa" para desactivarla.', 'error'); return; }
      CS.aviso('Promoción eliminada.');
      CS.ir('admin/precios');
    };
  }

  // ------------------------------------------------------ ingresos y reportes
  const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const nombreMes = (ym) => { const [a, m] = ym.split('-'); return `${MESES[Number(m) - 1]} ${a}`; };
  const fechaCorta = (s) => { const [a, m, d] = String(s).slice(0, 10).split('-'); return `${d}/${m}/${a}`; };
  const num = (n, dec = 0) => Number(n || 0).toLocaleString('es-VE', { minimumFractionDigits: dec, maximumFractionDigits: dec });

  function periodos() {
    const hoy = new Date();
    const y = hoy.getFullYear(), m = hoy.getMonth();
    return {
      mes: ['Este mes', iso(new Date(y, m, 1)), iso(hoy)],
      anterior: ['Mes anterior', iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))],
      anio: ['Este año', iso(new Date(y, 0, 1)), iso(hoy)]
    };
  }

  // Ordena el informe en tablas (se usan igual en pantalla y en el PDF)
  function armarInforme(r) {
    const mon = r.moneda || '';
    const precio = Number(r.precio_token) || 0;
    const estimado = (tokens) => precio ? `${num(tokens * precio, 2)} ${mon}` : '—';
    const regalados = r.por_concepto.filter((c) => Number(c.monto) === 0).reduce((n, c) => n + c.tokens, 0);
    const pagados = r.ingresos.reduce((n, i) => n + i.tokens, 0);
    return {
      tarjetas: [
        ...(r.ingresos.length ? r.ingresos.map((i) => [`${num(i.monto, 2)} ${i.moneda}`, `Ingresos (${i.operaciones} pagos)`])
          : [[`0,00 ${mon}`, 'Ingresos']]),
        [num(pagados), 'Tokens vendidos'],
        [num(regalados), 'Tokens regalados'],
        [num(r.consumo.tokens), `Tokens usados en ${r.consumo.desbloqueos} videos`],
        [precio ? `${num(precio, 2)} ${mon}` : '—', 'Valor de 1 token']
      ],
      conceptos: {
        cab: ['Concepto', 'Operaciones', 'Tokens', 'Monto'],
        filas: r.por_concepto.map((c) => [CONCEPTOS[c.concepto] || c.concepto, num(c.operaciones), num(c.tokens),
          Number(c.monto) > 0 ? `${num(c.monto, 2)} ${c.moneda}` : 'Sin cobro'])
      },
      mensual: {
        cab: ['Mes', 'Ingresos', 'Tokens vendidos', 'Tokens regalados'],
        filas: Object.values(r.mensual.reduce((acc, f) => {
          const k = f.mes;
          acc[k] ??= { mes: k, montos: [], pagados: 0, gratis: 0 };
          if (Number(f.monto) > 0) acc[k].montos.push(`${num(f.monto, 2)} ${f.moneda}`);
          acc[k].pagados += f.tokens_pagados; acc[k].gratis += f.tokens_gratis;
          return acc;
        }, {})).map((m) => [nombreMes(m.mes), m.montos.join(' + ') || '0,00', num(m.pagados), num(m.gratis)])
      },
      temas: {
        cab: ['Tema / curso', 'Desbloqueos', 'Usuarios', 'Tokens', 'Ingreso estimado'],
        filas: r.temas.map((t) => [t.nombre, num(t.desbloqueos), num(t.usuarios), num(t.tokens), estimado(t.tokens)])
      },
      videos: {
        cab: ['Video', 'Tema', 'Desbloqueos', 'Tokens', 'Ingreso estimado'],
        filas: r.videos.map((v) => [v.titulo, v.tema, `${num(v.desbloqueos)}${v.gratis ? ` (${v.gratis} gratis)` : ''}`, num(v.tokens), estimado(v.tokens)])
      },
      detalle: {
        cab: ['Fecha', 'Usuario', 'Concepto', 'Tokens', 'Monto'],
        filas: r.detalle.map((d) => [fechaCorta(d.creado_en), d.usuario_nombre || '—', CONCEPTOS[d.concepto] || d.concepto,
          num(d.tokens), Number(d.monto) > 0 ? `${num(d.monto, 2)} ${d.moneda}` : '—'])
      },
      nota: precio
        ? `Ingreso estimado = tokens usados × ${num(precio, 2)} ${mon}, el valor promedio cobrado por token ${r.precio_fuente === 'pagos' ? 'en el período' : 'según el tabulador (no hubo pagos en el período)'}.`
        : 'Sin pagos ni tabulador en la moneda principal: no se puede estimar el ingreso por video.'
    };
  }

  const tablaHtml = (t, vacio) => t.filas.length
    ? `<div class="tabla-caja"><table class="tabla"><thead><tr>${t.cab.map((c) => `<th>${CS.esc(c)}</th>`).join('')}</tr></thead>
       <tbody>${t.filas.map((f) => `<tr>${f.map((c) => `<td>${CS.esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
    : `<p class="ayuda">${vacio}</p>`;

  async function vistaReportes(desde, hasta) {
    const p = periodos();
    if (!desde || !hasta) { desde = p.mes[1]; hasta = p.mes[2]; }
    CS.cargando();
    const r = chequear(await CS.sb.rpc('admin_reporte', { p_desde: desde, p_hasta: hasta }));
    const inf = armarInforme(r);
    const activo = Object.entries(p).find(([, v]) => v[1] === desde && v[2] === hasta);
    const mon = r.moneda || '';
    const maxMes = Math.max(1, ...r.mensual.filter((m) => m.moneda === mon).map((m) => Number(m.monto)));

    pantalla('Ingresos y reportes', `
      <nav class="pestanas">${Object.entries(p).map(([k, v]) =>
        `<a href="#/admin/reportes/${v[1]}/${v[2]}" class="${activo && activo[0] === k ? 'activa' : ''}">${v[0]}</a>`).join('')}</nav>
      <form class="tarjeta dos-col" id="fp" novalidate style="align-items:end">
        ${campo('Desde', 'desde', desde, 'date')}
        ${campo('Hasta', 'hasta', hasta, 'date')}
        <button class="btn sec" type="submit" style="grid-column:1/-1">Ver período</button>
      </form>
      <p class="periodo">Del ${fechaCorta(desde)} al ${fechaCorta(hasta)}</p>
      <div class="stats">${inf.tarjetas.map(([n, t]) => `<div class="stat"><strong>${CS.esc(n)}</strong><span>${CS.esc(t)}</span></div>`).join('')}</div>
      <button class="btn" id="pdf" style="margin-bottom:18px">Exportar informe en PDF</button>

      <h3 class="paso">Tokens asignados por concepto</h3>
      ${tablaHtml(inf.conceptos, 'No se asignaron tokens en este período.')}

      <h3 class="paso">Ingresos de los últimos 12 meses</h3>
      ${r.mensual.some((m) => m.moneda === mon) ? `<div class="tarjeta barras">${r.mensual.filter((m) => m.moneda === mon).map((m) => `
        <div class="barra-fila"><span>${nombreMes(m.mes)}</span>
          <div class="barra-pista"><div class="barra-valor" style="width:${Math.max(2, Number(m.monto) / maxMes * 100)}%"></div></div>
          <strong>${num(m.monto, 2)}</strong></div>`).join('')}
        <p class="ayuda" style="margin:8px 0 0">Montos en ${CS.esc(mon)}.</p></div>` : ''}
      ${tablaHtml(inf.mensual, 'Sin movimientos en los últimos 12 meses.')}

      <h3 class="paso">Temas que más generan</h3>
      ${tablaHtml(inf.temas, 'Ningún video fue desbloqueado en este período.')}

      <h3 class="paso">Ingresos por video</h3>
      ${tablaHtml(inf.videos, 'Ningún video fue desbloqueado en este período.')}
      <p class="ayuda">${CS.esc(inf.nota)}</p>

      <h3 class="paso">Control de asignaciones</h3>
      ${tablaHtml(inf.detalle, 'Sin asignaciones en este período.')}`);

    const fp = q('#fp');
    fp.onsubmit = (e) => {
      e.preventDefault();
      if (!fp.desde.value || !fp.hasta.value || fp.desde.value > fp.hasta.value) { CS.aviso('Revisa las fechas del período.', 'error'); return; }
      CS.ir(`admin/reportes/${fp.desde.value}/${fp.hasta.value}`);
    };
    q('#pdf').onclick = async (e) => {
      e.target.disabled = true;
      try { await exportarPdf(r, inf); }
      catch (err) { console.error(err); CS.aviso('No se pudo generar el PDF.', 'error'); }
      finally { e.target.disabled = false; }
    };
  }

  function cargarScript(src) {
    if (document.querySelector(`script[src="${src}"]`)) return Promise.resolve();
    return new Promise((ok, mal) => {
      const s = document.createElement('script');
      s.src = src; s.onload = ok; s.onerror = mal;
      document.head.appendChild(s);
    });
  }

  async function imagenDataUrl(url) {
    const blob = await (await fetch(url)).blob();
    return await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(blob); });
  }

  async function exportarPdf(r, inf) {
    await cargarScript('vendor/jspdf.umd.min.js');
    await cargarScript('vendor/jspdf.plugin.autotable.min.js');
    const doc = new window.jspdf.jsPDF({ unit: 'pt', format: 'a4' });
    const ancho = doc.internal.pageSize.getWidth();
    const verde = [47, 122, 95];

    try { doc.addImage(await imagenDataUrl('img/logo.jpg'), 'JPEG', 40, 30, 56, 56); } catch (e) { /* sin logo */ }
    doc.setFont('helvetica', 'bold').setFontSize(18).setTextColor(...verde).text('Informe de ingresos', 108, 52);
    doc.setFont('helvetica', 'normal').setFontSize(10).setTextColor(90);
    doc.text('Círculo Silencioso', 108, 68);
    doc.text(`Período: ${fechaCorta(r.desde)} al ${fechaCorta(r.hasta)}`, 108, 82);
    doc.text(`Generado: ${new Date().toLocaleString('es-VE')}`, ancho - 40, 52, { align: 'right' });

    let y = 110;
    const estilo = { theme: 'grid', headStyles: { fillColor: verde, textColor: 255 }, styles: { fontSize: 9, cellPadding: 4 },
      margin: { left: 40, right: 40 }, alternateRowStyles: { fillColor: [244, 248, 246] } };
    const seccion = (titulo, tabla, vacio) => {
      if (y > doc.internal.pageSize.getHeight() - 90) { doc.addPage(); y = 50; }
      doc.setFont('helvetica', 'bold').setFontSize(12).setTextColor(...verde).text(titulo, 40, y);
      if (!tabla.filas.length) {
        doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(110).text(vacio, 40, y + 16);
        y += 36; return;
      }
      // La fuente estándar del PDF no tiene la raya "—": se usa un guion
      const cuerpo = tabla.filas.map((f) => f.map((c) => String(c).replace(/—/g, '-')));
      doc.autoTable({ ...estilo, startY: y + 8, head: [tabla.cab], body: cuerpo });
      y = doc.lastAutoTable.finalY + 24;
    };

    seccion('Resumen', { cab: ['Indicador', 'Valor'], filas: inf.tarjetas.map(([n, t]) => [t, n]) }, '');
    seccion('Tokens asignados por concepto', inf.conceptos, 'No se asignaron tokens en este período.');
    seccion('Temas que más generan', inf.temas, 'Ningún video fue desbloqueado en este período.');
    seccion('Ingresos por video', inf.videos, 'Ningún video fue desbloqueado en este período.');
    doc.setFont('helvetica', 'italic').setFontSize(8).setTextColor(110);
    doc.text(doc.splitTextToSize(inf.nota, ancho - 80), 40, y - 12);
    y += 6;
    seccion('Ingresos de los últimos 12 meses', inf.mensual, 'Sin movimientos en los últimos 12 meses.');
    seccion('Control de asignaciones de tokens', inf.detalle, 'Sin asignaciones en este período.');

    const paginas = doc.getNumberOfPages();
    for (let i = 1; i <= paginas; i++) {
      doc.setPage(i);
      doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(140);
      doc.text(`Página ${i} de ${paginas}`, ancho - 40, doc.internal.pageSize.getHeight() - 20, { align: 'right' });
    }

    const nombre = `informe-ingresos_${r.desde}_${r.hasta}.pdf`;
    const P = (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() && window.Capacitor.Plugins) || null;
    if (P && P.Filesystem && P.Share) {
      // En el teléfono: se guarda y se abre el menú para compartir (WhatsApp, correo, Drive…)
      const datos = doc.output('datauristring').split(',')[1];
      const res = await P.Filesystem.writeFile({ path: nombre, data: datos, directory: 'CACHE' });
      await P.Share.share({ title: 'Informe de ingresos', url: res.uri, dialogTitle: 'Guardar o enviar el informe' });
    } else {
      doc.save(nombre);
    }
  }

  // ---------------------------------------------------------- evaluaciones
  // Editor de la evaluación de un video (talleres y cursos)
  // Editor de preguntas (evaluaciones de video y pruebas de nivel)
  const preguntasDe = (ev) => (ev && ev.evaluacion_preguntas.length ? ev.evaluacion_preguntas.sort((a, b) => a.orden - b.orden).map((p) => ({
    tipo: p.tipo, enunciado: p.enunciado, opciones: p.opciones ? p.opciones.slice() : ['', ''], correcta: p.correcta ?? 0
  })) : [{ tipo: 'abierta', enunciado: '', opciones: ['', ''], correcta: 0 }]);

  function validarPreguntas(preguntas) {
    return preguntas.map((p, i) => {
      const enunciado = p.enunciado.trim();
      if (!enunciado) throw new Error(`Escribe el enunciado de la pregunta ${i + 1}.`);
      if (p.tipo === 'abierta') return { tipo: 'abierta', enunciado };
      const opciones = p.opciones.map((o) => o.trim());
      if (opciones.some((o) => !o)) throw new Error(`Completa todas las opciones de la pregunta ${i + 1}.`);
      return { tipo: 'opcion', enunciado, opciones, correcta: p.correcta };
    });
  }

  function editorPreguntas(preguntas) {
    const caja = q('#preguntas');
    function pintar() {
      caja.innerHTML = preguntas.map((p, i) => `
        <div class="pregunta-ed" data-i="${i}">
          <div class="fila"><strong>Pregunta ${i + 1} · ${p.tipo === 'abierta' ? 'Abierta' : 'Opción múltiple'}</strong>
            <button type="button" class="btn chico peligro" data-quitar="${i}" ${preguntas.length === 1 ? 'disabled' : ''}>Quitar</button></div>
          <label class="campo"><textarea rows="2" data-enunciado="${i}" placeholder="Escribe la pregunta">${CS.esc(p.enunciado)}</textarea></label>
          ${p.tipo === 'opcion' ? `
            <p class="ayuda" style="margin:0 0 8px">Marca la opción correcta.</p>
            ${p.opciones.map((o, k) => `<div class="opcion-ed">
              <input type="radio" name="correcta_${i}" data-correcta="${i}" value="${k}" ${p.correcta === k ? 'checked' : ''} aria-label="Correcta">
              <input type="text" data-opcion="${i}" data-k="${k}" value="${CS.esc(o)}" placeholder="Opción ${k + 1}" maxlength="200">
              <button type="button" class="flechita" data-quitar-op="${i}" data-k="${k}" ${p.opciones.length <= 2 ? 'disabled' : ''} aria-label="Quitar opción">✕</button>
            </div>`).join('')}
            <button type="button" class="btn chico sec" data-mas-op="${i}" ${p.opciones.length >= 6 ? 'disabled' : ''}>+ Opción</button>` : ''}
        </div>`).join('');
      caja.querySelectorAll('[data-enunciado]').forEach((t) => { t.oninput = () => { preguntas[t.dataset.enunciado].enunciado = t.value; }; });
      caja.querySelectorAll('[data-opcion]').forEach((t) => { t.oninput = () => { preguntas[t.dataset.opcion].opciones[t.dataset.k] = t.value; }; });
      caja.querySelectorAll('[data-correcta]').forEach((r) => { r.onchange = () => { preguntas[r.dataset.correcta].correcta = Number(r.value); }; });
      caja.querySelectorAll('[data-quitar]').forEach((b) => { b.onclick = () => { preguntas.splice(Number(b.dataset.quitar), 1); pintar(); }; });
      caja.querySelectorAll('[data-mas-op]').forEach((b) => { b.onclick = () => { preguntas[b.dataset.masOp].opciones.push(''); pintar(); }; });
      caja.querySelectorAll('[data-quitar-op]').forEach((b) => {
        b.onclick = () => {
          const p = preguntas[b.dataset.quitarOp], k = Number(b.dataset.k);
          p.opciones.splice(k, 1);
          if (p.correcta >= p.opciones.length || p.correcta === k) p.correcta = 0;
          else if (p.correcta > k) p.correcta -= 1;
          pintar();
        };
      });
    }
    pintar();
    q('#mas-abierta').onclick = () => { preguntas.push({ tipo: 'abierta', enunciado: '', opciones: ['', ''], correcta: 0 }); pintar(); };
    q('#mas-opcion').onclick = () => { preguntas.push({ tipo: 'opcion', enunciado: '', opciones: ['', ''], correcta: 0 }); pintar(); };
  }

  async function vistaEvaluacion(videoId) {
    CS.cargando();
    const [rv, re] = await Promise.all([
      CS.sb.from('videos').select('id, titulo, tema_id, temas(nombre, tipo)').eq('id', videoId).maybeSingle(),
      CS.sb.from('evaluaciones').select('*, evaluacion_preguntas(*)').eq('video_id', videoId).maybeSingle()
    ]);
    const v = chequear(rv), ev = chequear(re);
    if (!v) { CS.aviso('Video no encontrado.', 'error'); CS.ir('admin/temas'); return; }
    if (v.temas.tipo === 'tema') { CS.aviso('Las evaluaciones son para talleres y cursos.', 'error'); CS.ir('admin/tema/' + v.tema_id); return; }
    let nEntregas = 0;
    if (ev) {
      const rc = await CS.sb.from('entregas').select('id', { count: 'exact', head: true }).eq('evaluacion_id', ev.id);
      if (rc.error) throw rc.error;
      nEntregas = rc.count || 0;
    }
    const preguntas = preguntasDe(ev);

    pantalla('Evaluación', `
      <p class="ayuda" style="margin:0 0 12px">${TIPOS_ESTUDIO[v.temas.tipo][0]} <b>${CS.esc(v.temas.nombre)}</b> · después del video <b>${CS.esc(v.titulo)}</b>.
        ${v.temas.tipo === 'curso' ? 'El estudiante no podrá ver los videos siguientes hasta que apruebes esta evaluación.' : 'En un taller la evaluación no bloquea los videos siguientes.'}</p>
      <form class="tarjeta" id="f" novalidate>
        ${campo('Título', 'titulo', ev ? ev.titulo : `Evaluación: ${v.titulo}`, 'text', 'required maxlength="120"')}
        ${area('Instrucciones (opcional)', 'instrucciones', ev ? ev.instrucciones : '', 'rows="3"')}
        ${casilla('Evaluación activa', 'activo', ev ? ev.activo : true, 'Si la desactivas, no se pide ni bloquea el avance.')}
        <div id="preguntas"></div>
        <div class="acciones-fila">
          <button class="btn sec" type="button" id="mas-abierta">+ Pregunta abierta</button>
          <button class="btn sec" type="button" id="mas-opcion">+ Opción múltiple</button>
        </div>
        <p class="error"></p>
        <button class="btn" type="submit">Guardar evaluación</button>
      </form>
      ${nEntregas ? `<p class="ayuda" style="text-align:center">${nEntregas} entrega(s) recibidas. Si cambias las preguntas, las entregas anteriores conservan lo que se respondió.</p>` : ''}
      ${ev ? '<button class="btn peligro" id="borrar">Eliminar evaluación</button>' : ''}`);

    editorPreguntas(preguntas);

    const f = q('#f');
    f.onsubmit = (e) => {
      e.preventDefault();
      CS.enviar(f, async () => {
        const lista = validarPreguntas(preguntas);
        chequear(await CS.sb.rpc('guardar_evaluacion', {
          p_video: v.id, p_titulo: f.titulo.value.trim(), p_instrucciones: textoONull(f.instrucciones.value),
          p_activo: f.activo.checked, p_preguntas: lista
        }));
        CS.aviso('Evaluación guardada.');
        CS.ir('admin/tema/' + v.tema_id);
      });
    };
    const borrar = q('#borrar');
    if (borrar) borrar.onclick = async () => {
      if (nEntregas) {
        CS.aviso('Ya tiene entregas de estudiantes: no se puede eliminar. Desmarca "Evaluación activa" para dejar de pedirla.', 'error');
        return;
      }
      const ok = await CS.dialogo({ titulo: 'Eliminar evaluación', texto: `Se eliminará "${ev.titulo}" con sus preguntas.`, aceptar: 'Eliminar', peligro: true });
      if (!ok) return;
      try {
        chequear(await CS.sb.from('evaluaciones').delete().eq('id', ev.id));
        CS.aviso('Evaluación eliminada.');
        CS.ir('admin/tema/' + v.tema_id);
      } catch (e) { CS.aviso(CS.traducirError(e), 'error'); }
    };
  }

  // ---------------------------------------------------------- pruebas de nivel
  async function vistaPruebas() {
    CS.cargando();
    const [rp, ra] = await Promise.all([
      CS.sb.from('evaluaciones').select('id, titulo, nivel_objetivo, activo, evaluacion_preguntas(count)').is('video_id', null).order('nivel_objetivo').order('creado_en'),
      CS.sb.from('asignaciones_prueba').select('evaluacion_id, estado').in('estado', ['asignada', 'enviada'])
    ]);
    const pruebas = chequear(rp), asig = chequear(ra);
    const pend = {};
    asig.forEach((a) => { pend[a.evaluacion_id] = (pend[a.evaluacion_id] || 0) + 1; });
    pantalla('Pruebas de nivel', `
      <p class="ayuda" style="margin:0 0 12px">Crea cuestionarios para decidir si un usuario sube de nivel (0 a 7). Asígnalos desde la ficha de cada usuario;
        cuando la revises y la apruebes, el usuario sube automáticamente al nivel de la prueba.</p>
      <a class="btn" href="#/admin/prueba/nueva" style="margin-bottom:14px">+ Nueva prueba</a>
      ${pruebas.length ? `<div class="menu">${pruebas.map((p) => `<a class="menu-item" href="#/admin/prueba/${p.id}">
        <span><strong>${CS.esc(p.titulo)}</strong>
          <small>Sube al nivel ${p.nivel_objetivo} · ${p.evaluacion_preguntas[0] ? p.evaluacion_preguntas[0].count : 0} pregunta(s)${pend[p.id] ? ` · ${pend[p.id]} en curso` : ''}${p.activo ? '' : ' · <b class="oculto">Desactivada</b>'}</small></span>
        <span class="chip nivel">Nivel ${p.nivel_objetivo}</span></a>`).join('')}</div>`
        : '<div class="vacio"><p>Aún no hay pruebas de nivel.</p></div>'}`);
  }

  async function vistaPrueba(id) {
    CS.cargando();
    const nueva = id === 'nueva';
    let ev = null, nUsos = 0;
    if (!nueva) {
      ev = chequear(await CS.sb.from('evaluaciones').select('*, evaluacion_preguntas(*)').eq('id', id).is('video_id', null).maybeSingle());
      if (!ev) { CS.aviso('Prueba no encontrada.', 'error'); CS.ir('admin/pruebas'); return; }
      const rc = await CS.sb.from('asignaciones_prueba').select('id', { count: 'exact', head: true }).eq('evaluacion_id', ev.id);
      if (rc.error) throw rc.error;
      nUsos = rc.count || 0;
    }
    const preguntas = preguntasDe(ev);
    pantalla(nueva ? 'Nueva prueba' : 'Prueba de nivel', `
      <form class="tarjeta" id="f" novalidate>
        ${campo('Título', 'titulo', ev ? ev.titulo : '', 'text', 'required maxlength="120" placeholder="Ej: Prueba para nivel 2"')}
        ${lista('Si la aprueba, sube al', 'nivel', NIVELES.slice(1), String(ev ? ev.nivel_objetivo : 1))}
        ${area('Instrucciones (opcional)', 'instrucciones', ev ? ev.instrucciones : '', 'rows="3"')}
        ${casilla('Prueba activa', 'activo', ev ? ev.activo : true, 'Si la desactivas, no se puede asignar ni responder.')}
        <div id="preguntas"></div>
        <div class="acciones-fila">
          <button class="btn sec" type="button" id="mas-abierta">+ Pregunta abierta</button>
          <button class="btn sec" type="button" id="mas-opcion">+ Opción múltiple</button>
        </div>
        <p class="error"></p>
        <button class="btn" type="submit">Guardar prueba</button>
      </form>
      ${nUsos ? `<p class="ayuda" style="text-align:center">Asignada ${nUsos} vez/veces. Si cambias las preguntas, las respuestas ya enviadas no cambian.</p>` : ''}
      ${ev && !nUsos ? '<button class="btn peligro" id="borrar">Eliminar prueba</button>' : ''}`);
    editorPreguntas(preguntas);
    const f = q('#f');
    f.onsubmit = (e) => {
      e.preventDefault();
      CS.enviar(f, async () => {
        if (!f.titulo.value.trim()) throw new Error('Escribe el título de la prueba.');
        const lista = validarPreguntas(preguntas);
        chequear(await CS.sb.rpc('guardar_prueba', {
          p_id: ev ? ev.id : null, p_titulo: f.titulo.value.trim(), p_instrucciones: textoONull(f.instrucciones.value),
          p_nivel: Number(f.nivel.value), p_activo: f.activo.checked, p_preguntas: lista
        }));
        CS.aviso('Prueba guardada.');
        CS.ir('admin/pruebas');
      });
    };
    const borrar = q('#borrar');
    if (borrar) borrar.onclick = async () => {
      const ok = await CS.dialogo({ titulo: 'Eliminar prueba', texto: `Se eliminará "${ev.titulo}" con sus preguntas.`, aceptar: 'Eliminar', peligro: true });
      if (!ok) return;
      try {
        chequear(await CS.sb.from('evaluaciones').delete().eq('id', ev.id));
        CS.aviso('Prueba eliminada.');
        CS.ir('admin/pruebas');
      } catch (e) { CS.aviso(CS.traducirError(e), 'error'); }
    };
  }

  const SELECT_ENTREGA = '*, usuario:perfiles!entregas_usuario_id_fkey(id, nombre, correo), ' +
    'evaluacion:evaluaciones(titulo, nivel_objetivo, video:videos(titulo, tema:temas(id, nombre, tipo)))';
  const ESTADOS_ENTREGA = { pendiente: ['Por revisar', 'tokens'], aprobada: ['Aprobada', 'gratis'], repetir: ['Repetir', 'rechazada'] };

  // Entregas de los estudiantes
  async function vistaEntregas(filtro) {
    const est = filtro === 'revisadas' ? 'revisadas' : 'pendiente';
    CS.cargando();
    let consulta = CS.sb.from('entregas').select(SELECT_ENTREGA).limit(100);
    consulta = est === 'pendiente' ? consulta.eq('estado', 'pendiente').order('creado_en')
      : consulta.neq('estado', 'pendiente').order('revisado_en', { ascending: false });
    const datos = chequear(await consulta);
    pantalla('Evaluaciones', `
      <nav class="pestanas"><a href="#/admin/evaluaciones" class="${est === 'pendiente' ? 'activa' : ''}">Por revisar</a>
        <a href="#/admin/evaluaciones/revisadas" class="${est === 'revisadas' ? 'activa' : ''}">Revisadas</a></nav>
      ${datos.length ? `<div class="menu">${datos.map((d) => {
        const ev = d.evaluacion || {}, vid = ev.video || {}, tema = vid.tema || {};
        return `<a class="menu-item" href="#/admin/entrega/${d.id}">
          <span><strong>${CS.esc(d.usuario ? d.usuario.nombre || d.usuario.correo : '—')}</strong>
            <small>${CS.esc(ev.titulo || '')} · ${ev.nivel_objetivo ? `<b>Prueba de nivel → ${ev.nivel_objetivo}</b>` : `${tema.tipo ? TIPOS_ESTUDIO[tema.tipo][0] : ''} ${CS.esc(tema.nombre || '')}`}<br>
            Intento ${d.intento} · ${CS.fecha(d.creado_en)}${d.total_opcion ? ` · ${d.aciertos}/${d.total_opcion} aciertos` : ''}
            ${d.estrellas ? ` · <span class="estrellas">${estrellas(d.estrellas)}</span>` : ''}</small></span>
          <span class="precio ${ESTADOS_ENTREGA[d.estado][1]}">${ESTADOS_ENTREGA[d.estado][0]}</span>
        </a>`;
      }).join('')}</div>` : `<div class="vacio"><p>${est === 'pendiente' ? 'No hay evaluaciones por revisar.' : 'Aún no has revisado evaluaciones.'}</p></div>`}`);
  }

  async function vistaEntrega(id) {
    CS.cargando();
    const d = chequear(await CS.sb.from('entregas').select(SELECT_ENTREGA).eq('id', id).maybeSingle());
    if (!d) { CS.aviso('Entrega no encontrada.', 'error'); CS.ir('admin/evaluaciones'); return; }
    const ev = d.evaluacion || {}, vid = ev.video || {}, tema = vid.tema || {};
    const anteriores = chequear(await CS.sb.from('entregas').select('intento, estado, estrellas, comentario')
      .eq('evaluacion_id', d.evaluacion_id).eq('usuario_id', d.usuario_id).lt('intento', d.intento).order('intento'));
    const curso = tema.tipo === 'curso';

    pantalla('Revisar evaluación', `
      <div class="tarjeta">
        <div class="fila"><span>Estudiante</span><a href="#/admin/usuario/${d.usuario ? d.usuario.id : ''}"><strong>${CS.esc(d.usuario ? d.usuario.nombre || d.usuario.correo : '—')}</strong></a></div>
        ${ev.nivel_objetivo ? `<div class="fila"><span>Tipo</span><strong>Prueba de nivel · si la apruebas sube al nivel ${ev.nivel_objetivo}</strong></div>` : `
        <div class="fila"><span>${tema.tipo ? TIPOS_ESTUDIO[tema.tipo][0] : 'Tema'}</span><span>${CS.esc(tema.nombre || '')}</span></div>
        <div class="fila"><span>Video</span><span>${CS.esc(vid.titulo || '')}</span></div>`}
        <div class="fila"><span>Evaluación</span><strong>${CS.esc(ev.titulo || '')}</strong></div>
        <div class="fila"><span>Intento</span><span>${d.intento} · ${CS.fecha(d.creado_en)}</span></div>
        ${d.total_opcion ? `<div class="fila"><span>Opción múltiple</span><strong>${d.aciertos} de ${d.total_opcion} correctas</strong></div>` : ''}
      </div>
      ${anteriores.length ? `<div class="tarjeta"><h3>Intentos anteriores</h3>${anteriores.map((a) => `
        <div class="fila"><span>Intento ${a.intento}${a.comentario ? `<br><small style="color:var(--gris)">${CS.esc(a.comentario)}</small>` : ''}</span>
          <span><span class="estrellas">${estrellas(a.estrellas)}</span> ${ESTADOS_ENTREGA[a.estado][0]}</span></div>`).join('')}</div>` : ''}
      <h3 class="paso">Respuestas</h3>
      ${d.respuestas.map((r, i) => `<div class="tarjeta respuesta">
        <p class="enunciado"><b>${i + 1}.</b> ${CS.esc(r.enunciado)}</p>
        ${r.tipo === 'abierta' ? `<p class="texto-resp">${CS.esc(r.respuesta)}</p>`
          : `<ul class="opciones-resp">${r.opciones.map((o, k) => `<li class="${k === r.correcta ? 'correcta' : ''} ${k === r.elegida && k !== r.correcta ? 'errada' : ''}">
              ${k === r.elegida ? '●' : '○'} ${CS.esc(o)}${k === r.correcta ? ' ✓' : ''}</li>`).join('')}</ul>
             <p class="${r.acierto ? 'mas' : 'menos'}" style="margin:6px 0 0;font-weight:700">${r.acierto ? 'Correcta' : 'Incorrecta'}</p>`}
      </div>`).join('')}
      ${d.estado === 'pendiente' ? `
        <form class="tarjeta" id="f" novalidate>
          <h3>Calificación</h3>
          <div class="estrellas-sel" role="radiogroup" aria-label="Estrellas">
            ${[1, 2, 3, 4, 5].map((n) => `<label><input type="radio" name="estrellas" value="${n}"><span aria-label="${n} estrellas">★</span></label>`).join('')}
          </div>
          <div class="campo"><span>Decisión</span>
            <div class="opciones">
              <label><input type="radio" name="decision" value="aprobar"><span>Aprobar${ev.nivel_objetivo ? ` y subir al nivel ${ev.nivel_objetivo}` : curso ? ' y abrir el siguiente video' : ''}</span></label>
              <label><input type="radio" name="decision" value="repetir"><span>${ev.nivel_objetivo ? 'No aprobar (no sube de nivel)' : 'Pedir que la repita'}</span></label>
            </div>
          </div>
          ${area('Comentario para el estudiante (opcional)', 'comentario', '', 'rows="3" maxlength="1000"')}
          <p class="error"></p>
          <button class="btn" type="submit">Enviar calificación</button>
        </form>`
        : `<div class="tarjeta"><h3>Calificación</h3>
          <div class="fila"><span>Resultado</span><strong class="precio ${ESTADOS_ENTREGA[d.estado][1]}">${ESTADOS_ENTREGA[d.estado][0]}</strong></div>
          <div class="fila"><span>Estrellas</span><span class="estrellas">${estrellas(d.estrellas)}</span></div>
          ${d.comentario ? `<div class="fila"><span>Comentario</span><span>${CS.esc(d.comentario)}</span></div>` : ''}
          <div class="fila"><span>Revisada</span><span>${CS.fecha(d.revisado_en)}</span></div></div>`}`);

    const f = q('#f');
    if (!f) return;
    // Las estrellas se pintan hasta la elegida
    const marcas = [...f.querySelectorAll('input[name=estrellas]')];
    marcas.forEach((r) => {
      r.onchange = () => marcas.forEach((m) => m.parentElement.classList.toggle('llena', Number(m.value) <= Number(r.value)));
    });
    f.onsubmit = (e) => {
      e.preventDefault();
      CS.enviar(f, async () => {
        const n = f.querySelector('input[name=estrellas]:checked');
        const dec = f.querySelector('input[name=decision]:checked');
        if (!n) throw new Error('Elige de 1 a 5 estrellas.');
        if (!dec) throw new Error('Indica si la apruebas o si debe repetirla.');
        chequear(await CS.sb.rpc('revisar_entrega', {
          p_entrega: d.id, p_estrellas: Number(n.value), p_aprobada: dec.value === 'aprobar', p_comentario: textoONull(f.comentario.value)
        }));
        CS.aviso(ev.nivel_objetivo
          ? (dec.value === 'aprobar' ? `Prueba aprobada: el usuario sube al nivel ${ev.nivel_objetivo}.` : 'Prueba no aprobada. Le avisamos al usuario.')
          : (dec.value === 'aprobar' ? 'Evaluación aprobada. Le avisamos al estudiante.' : 'Le pedimos al estudiante que la repita.'));
        CS.ir('admin/evaluaciones');
      });
    };
  }

  // --------------------------------------------------------- formas de pago
  async function vistaPagos() {
    CS.cargando();
    const metodos = chequear(await CS.sb.from('metodos_pago').select('*').order('orden').order('creado_en'));
    pantalla('Formas de pago', `
      <p class="ayuda" style="margin:0 0 14px">Son las cuentas donde los usuarios te pagan. Las verán al recargar tokens, con un botón para copiar cada dato.</p>
      <a class="btn" href="#/admin/metodo/nuevo" style="margin-bottom:14px">+ Nueva forma de pago</a>
      ${metodos.length ? `<div class="menu">${metodos.map((m) => `
        <a class="menu-item" href="#/admin/metodo/${m.id}">
          <span><strong>${CS.esc(m.nombre)} <span class="chip">${METODOS[m.tipo]}</span></strong>
          <small>${CS.esc(m.moneda)} · ${CAMPOS_PAGO[m.tipo].map(([k]) => m.datos[k]).filter(Boolean).map(CS.esc).join(' · ') || 'Sin datos'}${m.activo ? '' : ' · <b class="oculto">Oculta</b>'}</small></span>
          <span class="flecha">›</span>
        </a>`).join('')}</div>`
        : '<div class="vacio"><p>Agrega tu pago móvil, tu cuenta bancaria o tu Binance Pay.</p></div>'}`);
  }

  async function vistaMetodo(id) {
    CS.cargando();
    const nuevo = id === 'nuevo';
    const cfg = chequear(await CS.sb.from('configuracion').select('moneda_base').eq('id', 1).maybeSingle()) || {};
    let m = { tipo: 'pago_movil', nombre: '', moneda: cfg.moneda_base || 'VES', datos: {}, instrucciones: '', orden: 0, activo: true };
    if (!nuevo) {
      m = chequear(await CS.sb.from('metodos_pago').select('*').eq('id', id).maybeSingle());
      if (!m) { CS.aviso('Forma de pago no encontrada.', 'error'); CS.ir('admin/pagos'); return; }
    }
    const camposDe = (tipo, datos) => CAMPOS_PAGO[tipo].map(([k, t]) => campo(t, 'd_' + k, datos[k], 'text', 'maxlength="120"')).join('');

    pantalla(nuevo ? 'Nueva forma de pago' : 'Editar forma de pago', `
      <form class="tarjeta" id="f" novalidate>
        ${lista('Tipo', 'tipo', Object.entries(METODOS), m.tipo)}
        ${campo('Nombre que verá el usuario', 'nombre', m.nombre, 'text', 'required maxlength="60" placeholder="Ej: Banesco, Mercantil, Binance"')}
        ${campo('Moneda', 'moneda', m.moneda, 'text', 'required maxlength="10"')}
        <p class="ayuda">Moneda en la que se paga con esta cuenta (ej. VES o USDT). El monto se calcula con el tabulador de esa moneda.</p>
        <div id="datos">${camposDe(m.tipo, m.datos)}</div>
        ${area('Instrucciones (opcional)', 'instrucciones', m.instrucciones, 'rows="3" placeholder="Ej: Coloca tu correo en el concepto del pago"')}
        ${campo('Orden', 'orden', m.orden, 'number', 'inputmode="numeric"')}
        ${casilla('Visible para los usuarios', 'activo', m.activo)}
        <p class="error"></p>
        <button class="btn" type="submit">${nuevo ? 'Agregar' : 'Guardar cambios'}</button>
      </form>
      ${nuevo ? '' : '<button class="btn peligro" id="borrar">Eliminar forma de pago</button>'}`);

    const f = q('#f');
    f.tipo.onchange = () => {
      const datos = Object.fromEntries([...f.querySelectorAll('#datos input')].map((i) => [i.name.slice(2), i.value]));
      q('#datos').innerHTML = camposDe(f.tipo.value, datos);
      if (f.tipo.value === 'binance_pay' && f.moneda.value.toUpperCase() === (cfg.moneda_base || 'VES')) f.moneda.value = 'USDT';
      else if (f.tipo.value !== 'binance_pay' && f.moneda.value.toUpperCase() === 'USDT') f.moneda.value = cfg.moneda_base || 'VES';
    };
    f.onsubmit = (e) => {
      e.preventDefault();
      CS.enviar(f, async () => {
        const nombre = f.nombre.value.trim();
        if (!nombre) throw new Error('Escribe el nombre que verá el usuario.');
        const moneda = f.moneda.value.trim().toUpperCase();
        if (!moneda) throw new Error('Indica la moneda.');
        const datos = {};
        CAMPOS_PAGO[f.tipo.value].forEach(([k]) => { const v = f['d_' + k].value.trim(); if (v) datos[k] = v; });
        if (!Object.keys(datos).length) throw new Error('Completa al menos un dato de la cuenta.');
        const fila = { tipo: f.tipo.value, nombre, moneda, datos, instrucciones: textoONull(f.instrucciones.value),
          orden: entero(f.orden.value) || 0, activo: f.activo.checked };
        if (nuevo) chequear(await CS.sb.from('metodos_pago').insert(fila));
        else chequear(await CS.sb.from('metodos_pago').update(fila).eq('id', m.id));
        CS.aviso(nuevo ? 'Forma de pago agregada.' : 'Cambios guardados.');
        CS.ir('admin/pagos');
      });
    };
    const borrar = q('#borrar');
    if (borrar) borrar.onclick = async () => {
      const ok = await CS.dialogo({ titulo: 'Eliminar forma de pago', texto: `Se eliminará "${m.nombre}". Las recargas ya reportadas conservan su método.`, aceptar: 'Eliminar', peligro: true });
      if (!ok) return;
      try {
        chequear(await CS.sb.from('metodos_pago').delete().eq('id', m.id));
        CS.aviso('Forma de pago eliminada.');
        CS.ir('admin/pagos');
      } catch (e) { CS.aviso(CS.traducirError(e), 'error'); }
    };
  }

  // ----------------------------------------------------------- sugerencias
  const CATEGORIAS_SUG = { idea: '💡 Idea nueva', mejora: '🛠️ Mejora', error: '🐞 Algo no funciona', contenido: '🎬 Contenido', otro: '💬 Otro' };
  const ESTADOS_SUG = { nueva: ['Nueva', 'tokens'], revisando: ['En revisión', 'tokens'], planificada: ['Planificada', 'gratis'], resuelta: ['Resuelta', 'gratis'], descartada: ['Descartada', 'rechazada'] };

  async function vistaSugerencias(filtro) {
    CS.cargando();
    const nuevas = filtro !== 'todas';
    let consulta = CS.sb.from('sugerencias').select('*, usuario:perfiles!sugerencias_usuario_id_fkey(nombre, correo)')
      .order('creado_en', { ascending: false }).limit(100);
    if (nuevas) consulta = consulta.eq('estado', 'nueva');
    const lista_ = chequear(await consulta);
    const conteo = {};
    if (!nuevas) lista_.forEach((s) => { conteo[s.categoria] = (conteo[s.categoria] || 0) + 1; });
    pantalla('Sugerencias', `
      <div class="pestanas">
        <a href="#/admin/sugerencias" class="${nuevas ? 'activa' : ''}">Nuevas</a>
        <a href="#/admin/sugerencias/todas" class="${nuevas ? '' : 'activa'}">Todas</a>
      </div>
      ${!nuevas && lista_.length ? `<p class="ayuda" style="margin:0 0 10px">${Object.entries(conteo).map(([k, n]) => `${CATEGORIAS_SUG[k]}: ${n}`).join(' · ')}</p>` : ''}
      ${lista_.length ? `<div class="menu">${lista_.map((s) => `
        <button type="button" class="menu-item sugerencia" data-id="${s.id}">
          <span><strong>${CATEGORIAS_SUG[s.categoria]} · ${CS.esc(s.usuario ? s.usuario.nombre || s.usuario.correo : '—')}</strong>
            <small>${CS.esc(s.mensaje)}</small>
            ${s.respuesta ? `<small class="respuesta"><b>Respuesta:</b> ${CS.esc(s.respuesta)}</small>` : ''}
            <small>${CS.fecha(s.creado_en)}</small></span>
          <span class="precio ${ESTADOS_SUG[s.estado][1]}">${ESTADOS_SUG[s.estado][0]}</span>
        </button>`).join('')}</div>`
        : `<div class="vacio"><p>${nuevas ? 'No hay sugerencias nuevas.' : 'Aún no hay sugerencias.'}</p></div>`}`);
    CS.$app.querySelectorAll('[data-id]').forEach((b) => {
      b.onclick = async () => {
        const s = lista_.find((x) => x.id === b.dataset.id);
        const datos = await CS.dialogo({
          titulo: 'Responder sugerencia',
          texto: s.mensaje,
          aceptar: 'Guardar y avisar',
          campos: lista('Estado', 'estado', Object.entries(ESTADOS_SUG).map(([k, [t]]) => [k, t]), s.estado === 'nueva' ? 'revisando' : s.estado) +
            area('Respuesta para el usuario (opcional)', 'respuesta', s.respuesta, 'rows="3" maxlength="1000"')
        });
        if (!datos) return;
        const { error } = await CS.sb.rpc('responder_sugerencia', { p_id: s.id, p_estado: datos.get('estado'), p_respuesta: textoONull(datos.get('respuesta')) });
        if (error) { CS.aviso(CS.traducirError(error), 'error'); return; }
        CS.aviso('Sugerencia actualizada. El usuario recibió una notificación.');
        vistaSugerencias(filtro);
      };
    });
  }

  // ----------------------------------------------------------------- salas
  async function vistaSalasAdmin() {
    CS.cargando();
    const [rs, rr] = await Promise.all([
      CS.sb.from('salas').select('*').order('es_general', { ascending: false }).order('orden').order('nombre'),
      CS.sb.rpc('admin_resumen')
    ]);
    const salas = chequear(rs), r = chequear(rr);
    pantalla('Salas de conversación', `
      <p class="ayuda" style="margin:0 0 14px">Los mensajes no se guardan en ningún lugar: solo los ve quien está conectado. ${r.conectados_chat} persona(s) conectada(s) ahora.
        Para moderar, entra a la sala: verás el nombre real de cada persona (aunque esté en modo anónimo) y podrás suspenderla del chat.</p>
      <a class="btn" href="#/admin/sala/nueva" style="margin-bottom:14px">+ Nueva sala</a>
      <div class="menu">${salas.map((s) => `
        <a class="menu-item" href="#/admin/sala/${s.id}">
          <span><strong>${CS.esc(s.nombre)}${s.es_general ? ' <span class="chip">General</span>' : ''}</strong>
          <small>${CS.esc(s.descripcion || 'Sin descripción')}${s.activo ? '' : ' · <b class="oculto">Cerrada</b>'}</small></span>
          <span class="flecha">›</span></a>`).join('')}</div>`);
  }

  async function vistaSalaAdmin(id) {
    CS.cargando();
    const nueva = id === 'nueva';
    let s = { nombre: '', descripcion: '', orden: 0, activo: true, es_general: false };
    if (!nueva) {
      s = chequear(await CS.sb.from('salas').select('*').eq('id', id).maybeSingle());
      if (!s) { CS.aviso('Sala no encontrada.', 'error'); CS.ir('admin/salas'); return; }
    }
    pantalla(nueva ? 'Nueva sala' : 'Editar sala', `
      <form class="tarjeta" id="f" novalidate>
        ${campo('Nombre', 'nombre', s.nombre, 'text', 'required maxlength="40" placeholder="Ej: Meditación, Dudas del curso"')}
        ${area('Descripción (opcional)', 'descripcion', s.descripcion, 'rows="2" maxlength="160"')}
        ${campo('Orden', 'orden', s.orden, 'number', 'inputmode="numeric"')}
        ${casilla('Abierta para los usuarios', 'activo', s.activo, s.es_general ? 'Es la sala general: si la cierras, nadie podrá conversar en ella.' : '')}
        <p class="error"></p>
        <button class="btn" type="submit">${nueva ? 'Crear sala' : 'Guardar cambios'}</button>
      </form>
      ${nueva ? '' : `<a class="btn sec" href="#/sala/${s.id}" style="margin-bottom:14px">Entrar a la sala</a>
        ${s.es_general ? '' : '<button class="btn peligro" id="borrar">Eliminar sala</button>'}`}`);
    const f = q('#f');
    f.onsubmit = (e) => {
      e.preventDefault();
      CS.enviar(f, async () => {
        const datos = { nombre: f.nombre.value.trim(), descripcion: textoONull(f.descripcion.value), orden: entero(f.orden.value) || 0, activo: f.activo.checked };
        if (!datos.nombre) throw new Error('Escribe el nombre de la sala.');
        if (nueva) chequear(await CS.sb.from('salas').insert(datos));
        else chequear(await CS.sb.from('salas').update(datos).eq('id', s.id));
        CS.aviso(nueva ? 'Sala creada.' : 'Cambios guardados.');
        CS.ir('admin/salas');
      });
    };
    const borrar = q('#borrar');
    if (borrar) borrar.onclick = async () => {
      const ok = await CS.dialogo({ titulo: 'Eliminar sala', texto: `Se eliminará "${s.nombre}". Quienes estén dentro saldrán.`, aceptar: 'Eliminar', peligro: true });
      if (!ok) return;
      try { chequear(await CS.sb.from('salas').delete().eq('id', s.id)); CS.aviso('Sala eliminada.'); CS.ir('admin/salas'); }
      catch (e) { CS.aviso(CS.traducirError(e), 'error'); }
    };
  }

  // --------------------------------------------------------------- ajustes
  async function vistaAjustes() {
    CS.cargando();
    const c = chequear(await CS.sb.from('configuracion').select('*').eq('id', 1).single());
    pantalla('Ajustes', `
      <form class="tarjeta" id="f" novalidate>
        ${campo('Moneda principal', 'moneda_base', c.moneda_base, 'text', 'maxlength="10" required')}
        ${campo('Tokens de bienvenida', 'tokens_bienvenida', c.tokens_bienvenida, 'number', 'min="0" inputmode="numeric"')}
        <p class="ayuda">Tokens que recibe cada usuario al registrarse (0 = ninguno).</p>
        ${campo('Días como "usuario nuevo"', 'dias_usuario_nuevo', c.dias_usuario_nuevo, 'number', 'min="0" inputmode="numeric"')}
        <p class="ayuda">Durante estos días, los videos marcados "Gratis para usuarios nuevos" no cuestan tokens.</p>
        ${area('Nota general para pagar (opcional)', 'datos_bancarios', c.datos_bancarios, 'rows="3" placeholder="Ej: Envía tu pago y repórtalo con el capture. Validamos de lunes a sábado."')}
        <p class="ayuda">Se muestra en la pantalla de recarga, sobre las formas de pago. Los datos de cada cuenta se cargan en <a href="#/admin/pagos">Formas de pago</a>.</p>
        <p class="error"></p>
        <button class="btn" type="submit">Guardar ajustes</button>
      </form>`);
    const f = q('#f');
    f.onsubmit = (e) => {
      e.preventDefault();
      CS.enviar(f, async () => {
        const datos = {
          moneda_base: f.moneda_base.value.trim().toUpperCase(),
          tokens_bienvenida: entero(f.tokens_bienvenida.value) || 0,
          dias_usuario_nuevo: entero(f.dias_usuario_nuevo.value) || 0,
          datos_bancarios: textoONull(f.datos_bancarios.value),
          actualizado_en: new Date().toISOString()
        };
        if (!datos.moneda_base) throw new Error('Indica la moneda principal.');
        if (datos.tokens_bienvenida < 0 || datos.dias_usuario_nuevo < 0) throw new Error('Los valores no pueden ser negativos.');
        chequear(await CS.sb.from('configuracion').update(datos).eq('id', 1));
        CS.estado.config = null; // se vuelve a leer en el catálogo
        CS.aviso('Ajustes guardados.');
      });
    };
  }

  // ------------------------------------------------------------------ rutas
  async function mostrar(partes, herramientas) {
    CS = herramientas;
    const [seccion, id, extra] = partes;
    switch (seccion || '') {
      case '': return vistaResumen();
      case 'recargas': return vistaRecargas(id);
      case 'temas': return vistaTemas();
      case 'tema': return vistaTema(id || 'nuevo');
      case 'video': return vistaVideo(id || 'nuevo', extra);
      case 'usuarios': return vistaUsuarios();
      case 'usuario': return vistaUsuario(id);
      case 'precios': return vistaPrecios();
      case 'paquete': return vistaPaquete(id || 'nuevo');
      case 'promocion': return vistaPromocion(id || 'nuevo');
      case 'ajustes': return vistaAjustes();
      case 'reportes': return vistaReportes(id, extra);
      case 'pagos': return vistaPagos();
      case 'metodo': return vistaMetodo(id || 'nuevo');
      case 'evaluacion': return vistaEvaluacion(id);
      case 'evaluaciones': return vistaEntregas(id);
      case 'entrega': return vistaEntrega(id);
      case 'asistente': return vistaAsistente();
      case 'pruebas': return vistaPruebas();
      case 'prueba': return vistaPrueba(id || 'nueva');
      case 'sugerencias': return vistaSugerencias(id);
      case 'salas': return vistaSalasAdmin();
      case 'sala': return vistaSalaAdmin(id || 'nueva');
      default: return CS.ir('admin');
    }
  }

  return { mostrar, leerEnlaceTelegram, CAMPOS_PAGO, METODOS, TIPOS_ESTUDIO };
})();

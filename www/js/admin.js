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
    bienvenida: 'Bienvenida'
  };
  const METODOS = { transferencia: 'Transferencia', pago_movil: 'Pago móvil' };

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
      <div class="menu">
        ${item('recargas', 'Recargas', 'Valida pagos y acredita tokens', r.recargas_pendientes || '')}
        ${item('reportes', 'Ingresos y reportes', 'Ganancias del mes, ingresos por video y PDF')}
        ${item('temas', 'Temas y videos', 'Crea cursos y vincula videos del canal')}
        ${item('usuarios', 'Usuarios', 'Saldos, accesos y permisos')}
        ${item('precios', 'Tokens y precios', 'Tabulador, paquetes y promociones')}
        ${item('ajustes', 'Ajustes', 'Bienvenida, usuarios nuevos y datos bancarios')}
      </div>`, false);
  }

  // ------------------------------------------------------------- recargas
  async function vistaRecargas(filtro) {
    const est = ['pendiente', 'aprobada', 'rechazada'].includes(filtro) ? filtro : 'pendiente';
    CS.cargando();
    const datos = chequear(await CS.sb.from('recargas')
      .select('*, usuario:perfiles!recargas_usuario_id_fkey(nombre, correo, saldo_tokens), paquete:paquetes(nombre), promocion:promociones(nombre)')
      .eq('estado', est).order('creado_en', { ascending: est === 'pendiente' }).limit(100));
    const pestanas = [['pendiente', 'Pendientes'], ['aprobada', 'Aprobadas'], ['rechazada', 'Rechazadas']]
      .map(([v, t]) => `<a href="#/admin/recargas/${v}" class="${v === est ? 'activa' : ''}">${t}</a>`).join('');

    pantalla('Recargas', `<nav class="pestanas">${pestanas}</nav>
      ${datos.length ? datos.map((r) => `
        <div class="tarjeta" data-id="${r.id}">
          <div class="fila"><strong>${CS.esc(r.usuario ? r.usuario.nombre || r.usuario.correo : '—')}</strong><span>${CS.fecha(r.creado_en)}</span></div>
          <div class="fila"><span>Correo</span><span>${CS.esc(r.usuario ? r.usuario.correo : '')}</span></div>
          <div class="fila"><span>Monto</span><strong>${dinero(r.monto, r.moneda)}</strong></div>
          <div class="fila"><span>Método</span><span>${METODOS[r.metodo_pago] || '—'}</span></div>
          <div class="fila"><span>Banco</span><span>${CS.esc(r.banco || '—')}</span></div>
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
    pantalla('Temas y videos', `
      <a class="btn" href="#/admin/tema/nuevo" style="margin-bottom:14px">+ Nuevo tema</a>
      ${temas.length ? `<div class="menu">${temas.map((t) => `
        <a class="menu-item" href="#/admin/tema/${t.id}">
          <span class="con-imagen">
            <span class="mini-img" ${t.portada_url ? `style="background-image:url('${CS.esc(t.portada_url)}')"` : ''}></span>
            <span><strong>${CS.esc(t.nombre)}</strong>
            <small>${t.cantidad_videos} video(s) activos${t.activo ? '' : ' · <b class="oculto">Oculto</b>'}</small></span>
          </span><span class="flecha">›</span>
        </a>`).join('')}</div>`
        : '<div class="vacio"><p>Crea tu primer tema para empezar a agregar videos.</p></div>'}`);
  }

  async function vistaTema(id) {
    CS.cargando();
    const nuevo = id === 'nuevo';
    let t = { nombre: '', descripcion: '', portada_url: null, orden: 0, activo: true };
    let videos = [];
    if (!nuevo) {
      const [rt, rv] = await Promise.all([
        CS.sb.from('temas').select('*').eq('id', id).maybeSingle(),
        CS.sb.from('videos').select('*, videos_telegram(video_id)').eq('tema_id', id).order('orden').order('creado_en')
      ]);
      t = chequear(rt);
      videos = chequear(rv);
      if (!t) { CS.aviso('Tema no encontrado.', 'error'); CS.ir('admin/temas'); return; }
    }
    const conEnlace = (v) => Array.isArray(v.videos_telegram) ? v.videos_telegram.length > 0 : !!v.videos_telegram;

    pantalla(nuevo ? 'Nuevo tema' : 'Editar tema', `
      <form class="tarjeta" id="f" novalidate>
        ${campo('Nombre del tema o curso', 'nombre', t.nombre, 'text', 'required maxlength="120"')}
        ${area('Descripción', 'descripcion', t.descripcion)}
        ${campoImagen('Imagen de portada', 'portada', t.portada_url)}
        ${campo('Orden en la lista', 'orden', t.orden, 'number', 'inputmode="numeric"')}
        <p class="ayuda">Los temas con número menor aparecen primero.</p>
        ${casilla('Visible para los usuarios', 'activo', t.activo)}
        <p class="error"></p>
        <button class="btn" type="submit">${nuevo ? 'Crear tema' : 'Guardar cambios'}</button>
      </form>
      ${nuevo ? '' : `
        <div class="seccion-titulo"><h3>Videos del tema</h3>
          <a class="btn chico" href="#/admin/video/nuevo/${t.id}">+ Agregar video</a></div>
        ${videos.length ? `<div class="menu">${videos.map((v) => `
          <a class="menu-item" href="#/admin/video/${v.id}">
            <span><strong>${CS.esc(v.titulo)}</strong>
            <small>${v.costo_tokens ? v.costo_tokens + ' tokens' : 'Gratis'}${v.gratis_para_nuevos ? ' · gratis para nuevos' : ''}${v.duracion_seg ? ' · ' + CS.duracion(v.duracion_seg) : ''}${v.activo ? '' : ' · <b class="oculto">Oculto</b>'}${conEnlace(v) ? '' : ' · <b class="oculto">Sin enlace de Telegram</b>'}</small></span>
            <span class="flecha">›</span>
          </a>`).join('')}</div>` : '<div class="vacio"><p>Este tema aún no tiene videos.</p></div>'}
        <button class="btn peligro" id="borrar" style="margin-top:20px">Eliminar tema</button>`}`);

    const f = q('#f');
    enlazarImagenes(f);
    f.onsubmit = (e) => {
      e.preventDefault();
      CS.enviar(f, async () => {
        const nombre = f.nombre.value.trim();
        if (!nombre) throw new Error('Escribe el nombre del tema.');
        const datos = {
          nombre,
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
    const temas = chequear(await CS.sb.from('temas').select('id, nombre').order('orden').order('creado_en'));
    let v = { tema_id: temaId, titulo: '', descripcion: '', miniatura_url: null, duracion_seg: null,
      costo_tokens: 0, gratis_para_nuevos: false, orden: 0, activo: true };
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
        ${lista('Tema', 'tema_id', temas.map((t) => [t.id, t.nombre]), v.tema_id)}
        ${campo('Título', 'titulo', v.titulo, 'text', 'required maxlength="160"')}
        ${area('Descripción', 'descripcion', v.descripcion)}
        ${campo('Enlace del video en Telegram', 'enlace', tg ? tg.enlace : '', 'url', 'placeholder="https://t.me/c/…/…" inputmode="url"')}
        <p class="ayuda">En el canal, mantén presionado el video → <b>Copiar enlace</b>, y pégalo aquí.</p>
        <div class="dos-col">
          ${campo('Costo en tokens', 'costo_tokens', v.costo_tokens, 'number', 'min="0" inputmode="numeric"')}
          ${campo('Duración (minutos)', 'minutos', v.duracion_seg ? Math.round(v.duracion_seg / 60) : '', 'number', 'min="0" inputmode="numeric"')}
        </div>
        <p class="ayuda">Costo 0 = gratis para todos.</p>
        ${casilla('Gratis para usuarios nuevos', 'gratis_para_nuevos', v.gratis_para_nuevos, 'Los usuarios recién registrados lo ven sin pagar (los días se definen en Ajustes).')}
        ${campoImagen('Miniatura', 'miniatura', v.miniatura_url)}
        ${campo('Orden dentro del tema', 'orden', v.orden, 'number', 'inputmode="numeric"')}
        ${casilla('Visible para los usuarios', 'activo', v.activo)}
        <p class="error"></p>
        <button class="btn" type="submit">${nuevo ? 'Agregar video' : 'Guardar cambios'}</button>
      </form>
      ${nuevo ? '' : `<p class="ayuda" style="text-align:center">${nAccesos} usuario(s) han desbloqueado este video.</p>
        <button class="btn peligro" id="borrar">Eliminar video</button>`}`);

    const f = q('#f');
    enlazarImagenes(f);
    f.onsubmit = (e) => {
      e.preventDefault();
      CS.enviar(f, async () => {
        const titulo = f.titulo.value.trim();
        if (!titulo) throw new Error('Escribe el título del video.');
        const costo = entero(f.costo_tokens.value);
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
          gratis_para_nuevos: f.gratis_para_nuevos.checked,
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
  async function vistaUsuarios() {
    CS.cargando();
    pantalla('Usuarios', `
      <label class="campo"><input id="buscar" type="search" placeholder="Buscar por nombre o correo"></label>
      <div id="resultados"></div>`);
    const caja = q('#resultados');
    const buscar = q('#buscar');
    let t;
    async function cargar() {
      let consulta = CS.sb.from('perfiles').select('id, nombre, correo, saldo_tokens, rol, activo, creado_en')
        .order('creado_en', { ascending: false }).limit(100);
      const texto = buscar.value.trim().replace(/[%,()]/g, '');
      if (texto) consulta = consulta.or(`nombre.ilike.%${texto}%,correo.ilike.%${texto}%`);
      try {
        const us = chequear(await consulta);
        caja.innerHTML = us.length ? `<div class="menu">${us.map((u) => `
          <a class="menu-item" href="#/admin/usuario/${u.id}">
            <span><strong>${CS.esc(u.nombre || u.correo)}${u.rol === 'admin' ? '<span class="etiqueta-admin">Admin</span>' : ''}</strong>
            <small>${CS.esc(u.correo)}${u.activo ? '' : ' · <b class="oculto">Desactivado</b>'}</small></span>
            <span class="saldo"><span class="moneda"></span>${u.saldo_tokens}</span>
          </a>`).join('')}</div>` : '<div class="vacio"><p>No se encontraron usuarios.</p></div>';
      } catch (e) { caja.innerHTML = `<p class="error">${CS.esc(CS.traducirError(e))}</p>`; }
    }
    buscar.oninput = () => { clearTimeout(t); t = setTimeout(cargar, 300); };
    cargar();
  }

  async function vistaUsuario(id) {
    CS.cargando();
    const [ru, ra, rp, rm] = await Promise.all([
      CS.sb.from('perfiles').select('*').eq('id', id).maybeSingle(),
      CS.sb.from('accesos').select('video_id, tokens_consumidos, creado_en, videos(titulo, temas(nombre))').eq('usuario_id', id).order('creado_en', { ascending: false }),
      CS.sb.from('progreso').select('video_id, completado, segundos_vistos').eq('usuario_id', id),
      CS.sb.from('movimientos').select('*').eq('usuario_id', id).order('creado_en', { ascending: false }).limit(30)
    ]);
    const u = chequear(ru), accesos = chequear(ra), progreso = chequear(rp), movs = chequear(rm);
    if (!u) { CS.aviso('Usuario no encontrado.', 'error'); CS.ir('admin/usuarios'); return; }
    const prog = Object.fromEntries(progreso.map((p) => [p.video_id, p]));
    const yo = u.id === CS.estado.perfil.id;
    const etiquetas = { recarga: 'Recarga', consumo: 'Video', bono: 'Bono', ajuste: 'Ajuste' };

    pantalla(u.nombre || u.correo, `
      <div class="tarjeta">
        <div class="fila"><span>Correo</span><span>${CS.esc(u.correo)}</span></div>
        <div class="fila"><span>Registrado</span><span>${CS.fecha(u.creado_en)}</span></div>
        <div class="fila"><span>Saldo</span><strong class="saldo-grande" style="font-size:1.4rem">${u.saldo_tokens} tokens</strong></div>
        <div class="acciones-fila">
          <button class="btn" id="asignar">Asignar tokens</button>
          <button class="btn sec" id="ajustar">Corregir saldo</button>
        </div>
      </div>
      <form class="tarjeta" id="f" novalidate>
        <h3>Permisos</h3>
        ${lista('Rol', 'rol', [['usuario', 'Usuario'], ['admin', 'Administrador']], u.rol)}
        ${casilla('Cuenta activa', 'activo', u.activo, 'Si la desactivas, el usuario no podrá entrar a la app.')}
        ${yo ? '<p class="ayuda">Esta es tu cuenta: no puedes quitarte el rol de administrador.</p>' : ''}
        <p class="error"></p>
        <button class="btn sec" type="submit">Guardar permisos</button>
      </form>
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
      </div>`);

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
      sel.onchange = () => { pago.hidden = !['transferencia', 'pago_movil'].includes(sel.value); };
      const fd = await espera;
      if (!fd) return;
      const tokens = entero(fd.get('tokens'));
      const concepto = fd.get('concepto');
      const esPago = ['transferencia', 'pago_movil'].includes(concepto);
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
    f.onsubmit = (e) => {
      e.preventDefault();
      CS.enviar(f, async () => {
        chequear(await CS.sb.rpc('admin_actualizar_usuario', { p_usuario: u.id, p_rol: f.rol.value, p_activo: f.activo.checked }));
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

      <div class="seccion-titulo"><h3>Paquetes</h3><a class="btn chico" href="#/admin/paquete/nuevo">+ Nuevo</a></div>
      ${paq.length ? `<div class="menu">${paq.map((p) => `
        <a class="menu-item" href="#/admin/paquete/${p.id}">
          <span><strong>${CS.esc(p.nombre)}</strong>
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

  async function vistaPaquete(id) {
    CS.cargando();
    const nuevo = id === 'nuevo';
    const cfg = chequear(await CS.sb.from('configuracion').select('moneda_base').eq('id', 1).maybeSingle()) || {};
    let p = { nombre: '', descripcion: '', tokens: '', tokens_bono: 0, precio: '', moneda: cfg.moneda_base || 'VES', orden: 0, activo: true };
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
        ${area('Datos para pagar', 'datos_bancarios', c.datos_bancarios, 'rows="6" placeholder="Banco, titular, cédula/RIF, número de cuenta, teléfono de pago móvil…"')}
        <p class="ayuda">El usuario los verá en la pantalla de recarga.</p>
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
      default: return CS.ir('admin');
    }
  }

  return { mostrar, leerEnlaceTelegram };
})();

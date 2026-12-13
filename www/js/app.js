/* Círculo Silencioso · app principal
 * Rutas (hash): #/login  #/registro  #/recuperar  #/inicio  #/tema/<id>
 *               #/video/<id>  #/recargar  #/perfil
 */
(function () {
  'use strict';

  const sb = window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
  });

  const estado = { sesion: null, perfil: null, config: null };
  const $app = document.getElementById('app');
  const $nav = document.getElementById('nav');
  const RUTAS_PUBLICAS = ['login', 'registro', 'recuperar'];

  // ---------------------------------------------------------------- utilidades
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const ICONO = {
    volver: '<svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    play: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
    candado: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>'
  };

  function ir(ruta) { location.hash = '#/' + ruta; }

  function duracion(seg) {
    if (!seg) return '';
    const h = Math.floor(seg / 3600), m = Math.floor((seg % 3600) / 60);
    return h ? `${h} h ${m} min` : `${m} min`;
  }

  function fecha(iso) {
    return new Date(iso).toLocaleDateString('es-VE', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  let toastTimer;
  function aviso(msg, tipo) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.className = 'toast' + (tipo === 'error' ? ' error' : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
  }

  function traducirError(err) {
    const m = (err && (err.message || err.error_description)) || String(err || '');
    const tabla = [
      [/invalid login credentials/i, 'Correo o contraseña incorrectos.'],
      [/email not confirmed/i, 'Debes confirmar tu correo antes de entrar.'],
      [/user already registered|already been registered/i, 'Ese correo ya está registrado. Inicia sesión.'],
      [/password should be at least/i, 'La contraseña debe tener al menos 6 caracteres.'],
      [/rate limit|too many|security purposes/i, 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.'],
      [/token has expired|otp.*(expired|invalid)|invalid.*otp/i, 'El código es incorrecto o ya venció.'],
      [/unable to validate email|invalid email/i, 'El correo no es válido.'],
      [/failed to fetch|network/i, 'Sin conexión. Revisa tu internet.'],
      [/same.*password|should be different/i, 'La nueva contraseña debe ser distinta a la anterior.']
    ];
    for (const [re, txt] of tabla) if (re.test(m)) return txt;
    return m || 'Ocurrió un error. Inténtalo de nuevo.';
  }

  function cargando() { $app.innerHTML = '<div class="cargando"><div class="giro"></div></div>'; }

  function barra(titulo, opciones) {
    const o = opciones || {};
    const izq = o.volver
      ? `<button class="volver" data-volver aria-label="Volver">${ICONO.volver}</button>`
      : '<img class="mini-logo" src="img/logo.jpg" alt="">';
    const saldo = estado.perfil
      ? `<a class="saldo" href="#/recargar" aria-label="Saldo de tokens"><span class="moneda"></span>${estado.perfil.saldo_tokens}</a>`
      : '';
    return `<header class="barra">${izq}<h1>${esc(titulo)}</h1>${saldo}</header>`;
  }

  function enlazarVolver() {
    const b = $app.querySelector('[data-volver]');
    if (b) b.onclick = () => (history.length > 1 ? history.back() : ir('inicio'));
  }

  function dialogo({ titulo, texto, aceptar, cancelar = 'Cancelar' }) {
    return new Promise((resolver) => {
      const fondo = document.createElement('div');
      fondo.className = 'fondo-dialogo';
      fondo.innerHTML = `<div class="dialogo" role="dialog" aria-modal="true">
        <h3>${esc(titulo)}</h3><p>${esc(texto)}</p>
        <div class="acciones">
          ${aceptar ? `<button class="btn" data-si>${esc(aceptar)}</button>` : ''}
          <button class="btn sec" data-no>${esc(cancelar)}</button>
        </div></div>`;
      const cerrar = (v) => { fondo.remove(); resolver(v); };
      fondo.addEventListener('click', (e) => { if (e.target === fondo) cerrar(false); });
      const si = fondo.querySelector('[data-si]');
      if (si) si.onclick = () => cerrar(true);
      fondo.querySelector('[data-no]').onclick = () => cerrar(false);
      document.body.appendChild(fondo);
    });
  }

  // Bloquea el botón mientras corre una acción y muestra errores en el formulario
  async function enviar(form, accion) {
    const btn = form.querySelector('button[type=submit]');
    const err = form.querySelector('.error');
    err.textContent = '';
    btn.disabled = true;
    try { await accion(); }
    catch (e) { err.textContent = traducirError(e); }
    finally { btn.disabled = false; }
  }

  // ------------------------------------------------------------------ datos
  async function cargarPerfil() {
    if (!estado.sesion) { estado.perfil = null; return; }
    const { data, error } = await sb.from('perfiles').select('*').eq('id', estado.sesion.user.id).single();
    if (error) throw error;
    estado.perfil = data;
  }

  async function cargarConfig() {
    if (estado.config) return estado.config;
    const { data } = await sb.from('configuracion').select('*').eq('id', 1).maybeSingle();
    estado.config = data || { dias_usuario_nuevo: 0 };
    return estado.config;
  }

  function esUsuarioNuevo() {
    if (!estado.perfil || !estado.config) return false;
    const limite = Date.now() - estado.config.dias_usuario_nuevo * 86400000;
    return new Date(estado.perfil.creado_en).getTime() > limite;
  }

  // Precio que verá el usuario para un video
  function precio(video, tieneAcceso) {
    if (tieneAcceso) return { clase: 'abierto', texto: 'Desbloqueado', costo: 0 };
    if (video.costo_tokens === 0) return { clase: 'gratis', texto: 'Gratis', costo: 0 };
    if (video.gratis_para_nuevos && esUsuarioNuevo()) return { clase: 'gratis', texto: 'Gratis para ti', costo: 0 };
    return { clase: 'tokens', texto: `${video.costo_tokens} tokens`, costo: video.costo_tokens };
  }

  // ------------------------------------------------------------ pantallas de acceso
  function vistaLogin() {
    $app.innerHTML = `
      <section class="acceso">
        <img class="logo" src="img/logo.jpg" alt="Círculo Silencioso">
        <h1>Bienvenido</h1>
        <p class="sub">Cursos, talleres y documentales</p>
        <form id="f" novalidate>
          <label class="campo"><span>Correo</span>
            <input name="correo" type="email" autocomplete="email" inputmode="email" required></label>
          <label class="campo"><span>Contraseña</span>
            <input name="clave" type="password" autocomplete="current-password" required></label>
          <p class="error"></p>
          <button class="btn" type="submit">Entrar</button>
        </form>
        <div class="enlaces">
          <a href="#/registro">Crear una cuenta</a>
          <a href="#/recuperar">¿Olvidaste tu contraseña?</a>
        </div>
      </section>`;
    const f = document.getElementById('f');
    f.onsubmit = (e) => {
      e.preventDefault();
      enviar(f, async () => {
        const correo = f.correo.value.trim().toLowerCase();
        if (!correo || !f.clave.value) throw new Error('Escribe tu correo y tu contraseña.');
        const { error } = await sb.auth.signInWithPassword({ email: correo, password: f.clave.value });
        if (error) throw error;
      });
    };
  }

  function vistaRegistro() {
    $app.innerHTML = `
      <section class="acceso">
        <img class="logo" src="img/logo.jpg" alt="Círculo Silencioso">
        <h1>Crear cuenta</h1>
        <p class="sub">Regístrate para ver los contenidos</p>
        <form id="f" novalidate>
          <label class="campo"><span>Nombre</span>
            <input name="nombre" autocomplete="name" required></label>
          <label class="campo"><span>Correo</span>
            <input name="correo" type="email" autocomplete="email" inputmode="email" required></label>
          <label class="campo"><span>Contraseña</span>
            <input name="clave" type="password" autocomplete="new-password" minlength="6" required></label>
          <p class="ayuda">Mínimo 6 caracteres.</p>
          <label class="campo"><span>Repite la contraseña</span>
            <input name="clave2" type="password" autocomplete="new-password" required></label>
          <p class="error"></p>
          <button class="btn" type="submit">Crear cuenta</button>
        </form>
        <div class="enlaces"><a href="#/login">Ya tengo cuenta</a></div>
      </section>`;
    const f = document.getElementById('f');
    f.onsubmit = (e) => {
      e.preventDefault();
      enviar(f, async () => {
        const nombre = f.nombre.value.trim();
        const correo = f.correo.value.trim().toLowerCase();
        if (!nombre || !correo) throw new Error('Completa tu nombre y tu correo.');
        if (f.clave.value.length < 6) throw new Error('La contraseña debe tener al menos 6 caracteres.');
        if (f.clave.value !== f.clave2.value) throw new Error('Las contraseñas no coinciden.');
        const { data, error } = await sb.auth.signUp({
          email: correo, password: f.clave.value, options: { data: { nombre } }
        });
        if (error) throw error;
        // Supabase no avisa si el correo ya existía: en ese caso no trae identidades
        if (data.user && data.user.identities && data.user.identities.length === 0) {
          throw new Error('Ese correo ya está registrado. Inicia sesión.');
        }
        if (!data.session) vistaCodigo(correo, 'signup');
      });
    };
  }

  // Verificación por código de 6 dígitos (registro o recuperación)
  function vistaCodigo(correo, tipo) {
    const recuperar = tipo === 'recovery';
    $app.innerHTML = `
      <section class="acceso">
        <img class="logo" src="img/logo.jpg" alt="Círculo Silencioso">
        <h1>${recuperar ? 'Nueva contraseña' : 'Confirma tu correo'}</h1>
        <p class="sub">Te enviamos un código a<br><strong>${esc(correo)}</strong></p>
        <form id="f" novalidate>
          <label class="campo"><span>Código del correo</span>
            <input name="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="10" required></label>
          ${recuperar ? `
          <label class="campo"><span>Nueva contraseña</span>
            <input name="clave" type="password" autocomplete="new-password" minlength="6" required></label>
          <label class="campo"><span>Repite la contraseña</span>
            <input name="clave2" type="password" autocomplete="new-password" required></label>` : ''}
          <p class="error"></p>
          <button class="btn" type="submit">${recuperar ? 'Cambiar contraseña' : 'Confirmar'}</button>
        </form>
        <div class="enlaces">
          <a href="#" id="reenviar">Reenviar código</a>
          <a href="#/login">Volver a iniciar sesión</a>
        </div>
      </section>`;
    const f = document.getElementById('f');
    f.onsubmit = (e) => {
      e.preventDefault();
      enviar(f, async () => {
        const token = f.codigo.value.replace(/\D/g, '');
        if (!token) throw new Error('Escribe el código que llegó a tu correo.');
        if (recuperar) {
          if (f.clave.value.length < 6) throw new Error('La contraseña debe tener al menos 6 caracteres.');
          if (f.clave.value !== f.clave2.value) throw new Error('Las contraseñas no coinciden.');
        }
        // En recuperación, no saltar a Inicio hasta guardar la nueva contraseña
        estado.cambiandoClave = recuperar;
        try {
          const { error } = await sb.auth.verifyOtp({ email: correo, token, type: tipo });
          if (error) throw error;
          if (recuperar) {
            const r = await sb.auth.updateUser({ password: f.clave.value });
            if (r.error) throw r.error;
            aviso('Contraseña actualizada.');
            ir('inicio');
          }
        } finally { estado.cambiandoClave = false; }
      });
    };
    document.getElementById('reenviar').onclick = async (e) => {
      e.preventDefault();
      const r = recuperar
        ? await sb.auth.resetPasswordForEmail(correo)
        : await sb.auth.resend({ type: 'signup', email: correo });
      if (r.error) aviso(traducirError(r.error), 'error'); else aviso('Código reenviado.');
    };
  }

  function vistaRecuperar() {
    $app.innerHTML = `
      <section class="acceso">
        <img class="logo" src="img/logo.jpg" alt="Círculo Silencioso">
        <h1>Recuperar contraseña</h1>
        <p class="sub">Te enviaremos un código a tu correo</p>
        <form id="f" novalidate>
          <label class="campo"><span>Correo</span>
            <input name="correo" type="email" autocomplete="email" inputmode="email" required></label>
          <p class="error"></p>
          <button class="btn" type="submit">Enviar código</button>
        </form>
        <div class="enlaces"><a href="#/login">Volver a iniciar sesión</a></div>
      </section>`;
    const f = document.getElementById('f');
    f.onsubmit = (e) => {
      e.preventDefault();
      enviar(f, async () => {
        const correo = f.correo.value.trim().toLowerCase();
        if (!correo) throw new Error('Escribe tu correo.');
        const { error } = await sb.auth.resetPasswordForEmail(correo);
        if (error) throw error;
        vistaCodigo(correo, 'recovery');
      });
    };
  }

  // -------------------------------------------------------------- catálogo
  async function vistaInicio() {
    cargando();
    const { data: temas, error } = await sb.from('temas_resumen').select('*')
      .eq('activo', true).order('orden').order('creado_en');
    if (error) throw error;
    const nombre = (estado.perfil.nombre || '').split(' ')[0];
    $app.innerHTML = barra('Círculo Silencioso') + `
      <div class="contenido">
        <div class="saludo"><h2>Hola${nombre ? ', ' + esc(nombre) : ''}</h2><p>¿Qué quieres aprender hoy?</p></div>
        ${temas.length ? `<div class="temas">${temas.map((t) => `
          <a class="tema" href="#/tema/${t.id}">
            <div class="portada" ${t.portada_url ? `style="background-image:url('${esc(t.portada_url)}')"` : ''}>
              ${t.portada_url ? '' : '<img src="img/logo.jpg" alt="">'}
            </div>
            <div class="cuerpo">
              <h3>${esc(t.nombre)}</h3>
              ${t.descripcion ? `<p>${esc(t.descripcion)}</p>` : ''}
              <span class="chip">${t.cantidad_videos} ${t.cantidad_videos === 1 ? 'video' : 'videos'}</span>
            </div>
          </a>`).join('')}</div>`
          : `<div class="vacio"><img src="img/logo.jpg" alt=""><p>Muy pronto tendremos contenidos para ti.</p></div>`}
      </div>`;
  }

  async function vistaTema(id) {
    cargando();
    const [rt, rv, ra, rp] = await Promise.all([
      sb.from('temas').select('*').eq('id', id).maybeSingle(),
      sb.from('videos').select('*').eq('tema_id', id).eq('activo', true).order('orden').order('creado_en'),
      sb.from('accesos').select('video_id'),
      sb.from('progreso').select('video_id, completado'),
      cargarConfig()
    ]);
    for (const r of [rt, rv, ra, rp]) if (r.error) throw r.error;
    if (!rt.data) { aviso('Ese tema no está disponible.', 'error'); ir('inicio'); return; }
    const t = rt.data;
    const accesos = new Set(ra.data.map((a) => a.video_id));
    const vistos = new Set(rp.data.filter((p) => p.completado).map((p) => p.video_id));

    $app.innerHTML = barra(t.nombre, { volver: true }) + `
      <div class="contenido">
        <div class="cabecera-tema">
          ${t.portada_url ? `<div class="portada" style="background-image:url('${esc(t.portada_url)}')"></div>` : ''}
          ${t.descripcion ? `<p>${esc(t.descripcion)}</p>` : ''}
        </div>
        ${rv.data.length ? `<div class="videos">${rv.data.map((v) => {
          const p = precio(v, accesos.has(v.id));
          return `<a class="video" href="#/video/${v.id}">
            <div class="mini" ${v.miniatura_url ? `style="background-image:url('${esc(v.miniatura_url)}')"` : ''}>
              ${v.miniatura_url ? '' : ICONO.play}
            </div>
            <div class="info">
              <h3>${esc(v.titulo)}</h3>
              <div class="meta">
                <span class="precio ${p.clase}">${p.texto}</span>
                ${v.duracion_seg ? `<span>${duracion(v.duracion_seg)}</span>` : ''}
                ${vistos.has(v.id) ? '<span class="visto">✓ Visto</span>' : ''}
              </div>
            </div>
          </a>`;
        }).join('')}</div>`
          : '<div class="vacio"><p>Este tema aún no tiene videos.</p></div>'}
      </div>`;
    enlazarVolver();
  }

  async function vistaVideo(id) {
    cargando();
    const [rv, ra] = await Promise.all([
      sb.from('videos').select('*, temas(nombre)').eq('id', id).maybeSingle(),
      sb.from('accesos').select('video_id').eq('video_id', id),
      cargarConfig()
    ]);
    if (rv.error) throw rv.error;
    if (ra.error) throw ra.error;
    const v = rv.data;
    if (!v) { aviso('Ese video no está disponible.', 'error'); ir('inicio'); return; }
    const tieneAcceso = ra.data.length > 0 || estado.perfil.rol === 'admin';
    const p = precio(v, tieneAcceso);

    $app.innerHTML = barra(v.temas ? v.temas.nombre : 'Video', { volver: true }) + `
      <div class="contenido detalle">
        <div class="reproductor" ${v.miniatura_url ? `style="background-image:linear-gradient(rgba(0,0,0,.55),rgba(0,0,0,.55)),url('${esc(v.miniatura_url)}')"` : ''}>
          ${tieneAcceso
            ? `<div><div class="candado">${ICONO.play.replace('<svg', '<svg style="fill:#fff;stroke:none"')}</div>
                 <div>El reproductor estará disponible en la próxima versión.</div></div>`
            : `<div><div class="candado">${ICONO.candado}</div><div>Contenido bloqueado</div></div>`}
        </div>
        <h2>${esc(v.titulo)}</h2>
        <div class="meta">
          <span class="precio ${p.clase}">${p.texto}</span>
          ${v.duracion_seg ? `<span>${duracion(v.duracion_seg)}</span>` : ''}
        </div>
        ${v.descripcion ? `<div class="desc">${esc(v.descripcion)}</div>` : ''}
        ${tieneAcceso ? '' : `<button class="btn" id="desbloquear">
            ${p.costo ? `Desbloquear por ${p.costo} tokens` : 'Ver gratis'}</button>`}
      </div>`;
    enlazarVolver();

    const btn = document.getElementById('desbloquear');
    if (!btn) return;
    btn.onclick = async () => {
      if (p.costo > estado.perfil.saldo_tokens) {
        const recargar = await dialogo({
          titulo: 'Te faltan tokens',
          texto: `Este video cuesta ${p.costo} tokens y tienes ${estado.perfil.saldo_tokens}. Recarga para desbloquearlo.`,
          aceptar: 'Recargar tokens'
        });
        if (recargar) ir('recargar');
        return;
      }
      if (p.costo) {
        const ok = await dialogo({
          titulo: 'Desbloquear video',
          texto: `Se descontarán ${p.costo} tokens de tu saldo. Podrás ver este video siempre que quieras.`,
          aceptar: `Usar ${p.costo} tokens`
        });
        if (!ok) return;
      }
      btn.disabled = true;
      const { data, error } = await sb.rpc('desbloquear_video', { p_video_id: id });
      btn.disabled = false;
      if (error) { aviso(traducirError(error), 'error'); return; }
      if (!data.ok) { aviso('No tienes tokens suficientes.', 'error'); return; }
      estado.perfil.saldo_tokens = data.saldo;
      aviso(data.tokens_consumidos ? `¡Listo! Se usaron ${data.tokens_consumidos} tokens.` : '¡Listo! Ya puedes ver este video.');
      vistaVideo(id);
    };
  }

  function vistaRecargar() {
    $app.innerHTML = barra('Recargar tokens') + `
      <div class="contenido">
        <div class="tarjeta">
          <h3>Tu saldo</h3>
          <div class="saldo-grande">${estado.perfil.saldo_tokens} tokens</div>
        </div>
        <div class="aviso">Muy pronto podrás ver los paquetes y registrar tu pago desde aquí.</div>
      </div>`;
  }

  async function vistaPerfil() {
    cargando();
    const { data: movs, error } = await sb.from('movimientos').select('*')
      .eq('usuario_id', estado.perfil.id).order('creado_en', { ascending: false }).limit(20);
    if (error) throw error;
    const pf = estado.perfil;
    const etiquetas = { recarga: 'Recarga', consumo: 'Video desbloqueado', bono: 'Bono', ajuste: 'Ajuste' };
    $app.innerHTML = barra('Mi perfil') + `
      <div class="contenido">
        <div class="tarjeta">
          <h3>${esc(pf.nombre || 'Sin nombre')}${pf.rol === 'admin' ? '<span class="etiqueta-admin">Administrador</span>' : ''}</h3>
          <div class="fila"><span>Correo</span><span>${esc(pf.correo)}</span></div>
          <div class="fila"><span>Miembro desde</span><span>${fecha(pf.creado_en)}</span></div>
          <div class="fila"><span>Saldo</span><strong>${pf.saldo_tokens} tokens</strong></div>
        </div>
        <form class="tarjeta" id="f" novalidate>
          <h3>Cambiar mi nombre</h3>
          <label class="campo"><span>Nombre</span><input name="nombre" value="${esc(pf.nombre || '')}" required></label>
          <p class="error"></p>
          <button class="btn sec" type="submit">Guardar</button>
        </form>
        <div class="tarjeta">
          <h3>Movimientos de tokens</h3>
          ${movs.length ? movs.map((m) => `
            <div class="fila">
              <span>${etiquetas[m.tipo] || m.tipo}<br><small style="color:var(--gris)">${fecha(m.creado_en)}</small></span>
              <span class="${m.cantidad > 0 ? 'mas' : 'menos'}">${m.cantidad > 0 ? '+' : ''}${m.cantidad}</span>
            </div>`).join('') : '<p style="color:var(--gris);margin:0">Aún no tienes movimientos.</p>'}
        </div>
        <button class="btn peligro" id="salir">Cerrar sesión</button>
        <p style="text-align:center;color:var(--gris);font-size:.8rem;margin-top:16px">Versión ${CONFIG.version}</p>
      </div>`;
    const f = document.getElementById('f');
    f.onsubmit = (e) => {
      e.preventDefault();
      enviar(f, async () => {
        const nombre = f.nombre.value.trim();
        if (!nombre) throw new Error('Escribe tu nombre.');
        const { error: err } = await sb.from('perfiles').update({ nombre }).eq('id', pf.id);
        if (err) throw err;
        estado.perfil.nombre = nombre;
        aviso('Nombre actualizado.');
      });
    };
    document.getElementById('salir').onclick = async () => {
      const ok = await dialogo({ titulo: 'Cerrar sesión', texto: '¿Quieres salir de tu cuenta?', aceptar: 'Cerrar sesión' });
      if (ok) await sb.auth.signOut();
    };
  }

  // ------------------------------------------------------------------ router
  async function router() {
    const partes = location.hash.replace(/^#\/?/, '').split('/');
    const ruta = partes[0] || (estado.sesion ? 'inicio' : 'login');
    const id = partes[1];

    if (!estado.sesion && !RUTAS_PUBLICAS.includes(ruta)) { ir('login'); return; }
    if (estado.sesion && RUTAS_PUBLICAS.includes(ruta)) { ir('inicio'); return; }

    const publica = RUTAS_PUBLICAS.includes(ruta);
    $nav.hidden = publica;
    document.body.classList.toggle('sin-nav', publica);
    $nav.querySelectorAll('a').forEach((a) => a.classList.toggle('activo', a.dataset.ruta === ruta));
    window.scrollTo(0, 0);

    try {
      if (!publica && !estado.perfil) await cargarPerfil();
      switch (ruta) {
        case 'login': return vistaLogin();
        case 'registro': return vistaRegistro();
        case 'recuperar': return vistaRecuperar();
        case 'inicio': return await vistaInicio();
        case 'tema': return await vistaTema(id);
        case 'video': return await vistaVideo(id);
        case 'recargar': return vistaRecargar();
        case 'perfil': return await vistaPerfil();
        default: return ir('inicio');
      }
    } catch (e) {
      console.error(e);
      $app.innerHTML = barra('Círculo Silencioso') + `
        <div class="contenido"><div class="vacio"><p>${esc(traducirError(e))}</p>
        <button class="btn sec" id="reintentar">Reintentar</button></div></div>`;
      document.getElementById('reintentar').onclick = router;
    }
  }

  // Botón "atrás" de Android
  const AppNativa = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
  if (AppNativa) {
    AppNativa.addListener('backButton', () => {
      const ruta = location.hash.replace(/^#\/?/, '').split('/')[0];
      const fondo = document.querySelector('.fondo-dialogo');
      if (fondo) { fondo.remove(); return; }
      if (['inicio', 'login', ''].includes(ruta)) AppNativa.exitApp();
      else history.back();
    });
  }

  // ------------------------------------------------------------------ inicio
  sb.auth.onAuthStateChange((evento, sesion) => {
    const antes = estado.sesion;
    estado.sesion = sesion;
    if (evento === 'SIGNED_OUT') { estado.perfil = null; ir('login'); return; }
    if (evento === 'SIGNED_IN' && !antes && !estado.cambiandoClave) { estado.perfil = null; setTimeout(() => ir('inicio'), 0); }
  });

  window.addEventListener('hashchange', router);

  sb.auth.getSession().then(({ data }) => {
    estado.sesion = data.session;
    router();
  });
})();

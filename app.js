/* LIFEMANAGER: interfaz, autenticación y sincronización por usuario. */
(() => {
  'use strict';

  const LEGACY_DATA_KEY = 'lifemanager-data-v1';
  const LEGACY_THEME_KEY = 'lifemanager-theme';
  const LEGACY_OWNER_KEY = 'lifemanager-legacy-owner-v1';
  const ACCOUNT_DATA_PREFIX = 'lifemanager-account-data-v1:';
  const OUTBOX_PREFIX = 'lifemanager-outbox-v1:';
  const CATEGORIES = {
    income: ['Salario', 'Freelance', 'Inversiones', 'Ventas', 'Otros ingresos'],
    expense: ['Vivienda', 'Alimentación', 'Transporte', 'Servicios', 'Salud', 'Ocio', 'Educación', 'Otros gastos']
  };
  const PRIORITIES = { high: 'Alta', medium: 'Media', low: 'Baja' };
  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => [...document.querySelectorAll(selector)];
  const todayISO = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  };
  const makeId = () => crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const escapeHTML = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const currency = new Intl.NumberFormat('es-PA', { style: 'currency', currency: 'USD' });
  const dateFormat = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', year: 'numeric' });

  let state = { tasks: [], transactions: [] };
  let activeView = 'dashboard';
  let statusFilter = 'all';
  let editingTaskId = null;
  let editingTransactionId = null;
  let toastTimer;
  let supabaseClient = null;
  let currentUser = null;
  let currentTheme = 'light';
  let authTransition = 0;
  let loadingUserId = null;
  let syncQueue = [];
  let syncRunning = false;
  let pendingLegacySnapshot = null;
  let passwordRecoveryPending = /(?:^|[&#])type=recovery(?:&|$)/.test(location.hash) || new URLSearchParams(location.search).get('type') === 'recovery';

  function userDataKey(userId) { return `${ACCOUNT_DATA_PREFIX}${userId}`; }
  function outboxKey(userId) { return `${OUTBOX_PREFIX}${userId}`; }
  function isValidTask(item) {
    return item && typeof item.id === 'string' && typeof item.title === 'string' && typeof item.completed === 'boolean' && ['high', 'medium', 'low'].includes(item.priority);
  }
  function isValidTransaction(item) {
    return item && typeof item.id === 'string' && typeof item.title === 'string' && ['income', 'expense'].includes(item.type) && Number.isFinite(Number(item.amount)) && Number(item.amount) > 0 && typeof item.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.date) && typeof item.category === 'string';
  }
  function safeRead(key, fallback = null) {
    try {
      const value = localStorage.getItem(key);
      return value === null ? fallback : JSON.parse(value);
    } catch (error) {
      console.warn(`No se pudo leer ${key}.`, error);
      return fallback;
    }
  }
  function safeWrite(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (error) { console.error(`No se pudo guardar ${key}.`, error); return false; }
  }
  function showToast(message) {
    const toast = $('#toast'); toast.textContent = message; toast.classList.add('visible');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('visible'), 3000);
  }
  function setSyncStatus(message, kind = '') {
    const node = $('#sync-status');
    node.textContent = message;
    node.className = `sync-status${kind ? ` sync-${kind}` : ''}`;
    node.title = message;
  }
  function showAuthMessage(message = '', kind = 'info') {
    const node = $('#auth-feedback');
    node.textContent = message;
    node.className = `auth-message${message ? ` auth-message-${kind}` : ' hidden'}`;
  }
  function authErrorMessage(error) {
    const raw = String(error?.message || error || '').toLowerCase();
    if (/fetch|network|failed to fetch|load failed|networkerror/.test(raw)) return 'No se pudo conectar con Supabase. Revisa tu conexión e inténtalo de nuevo.';
    if (/database error saving new user/.test(raw)) return 'Supabase no pudo crear la cuenta. Comprueba la configuración de Auth y las restricciones de registro del proyecto.';
    if (/invalid login credentials|invalid credentials/.test(raw)) return 'El correo o la contraseña no son correctos.';
    if (/already registered|user already exists/.test(raw)) return 'Ya existe una cuenta con ese correo. Prueba iniciar sesión.';
    if (/password should be at least|weak password|password is too short/.test(raw)) return 'La contraseña debe cumplir los requisitos de seguridad de Supabase.';
    if (/email not confirmed/.test(raw)) return 'Confirma tu correo desde el enlace que Supabase te envió antes de iniciar sesión.';
    return error?.message || 'No se pudo completar la solicitud. Inténtalo de nuevo.';
  }
  function showAuthMode(mode, message = '', kind = 'info') {
    const forms = { login: '#login-form', signup: '#signup-form', forgot: '#forgot-form', recovery: '#recovery-form' };
    const headings = {
      login: ['Qué bueno verte.', 'Inicia sesión para continuar con tu día.'],
      signup: ['Tu espacio empieza aquí.', 'Crea tu cuenta con correo y contraseña.'],
      forgot: ['Recuperemos tu acceso.', 'Te enviaremos un enlace para cambiar tu contraseña.'],
      recovery: ['Elige una contraseña nueva.', 'Usa al menos 8 caracteres.']
    };
    Object.entries(forms).forEach(([key, selector]) => $(selector).classList.toggle('hidden', key !== mode));
    $('#auth-title').textContent = headings[mode][0];
    $('#auth-description').textContent = headings[mode][1];
    $('#auth-footer').classList.toggle('hidden', mode === 'forgot' || mode === 'recovery');
    $('#auth-footer').innerHTML = mode === 'signup'
      ? '¿Ya tienes cuenta? <button class="auth-text-button" type="button" data-auth-mode="login">Iniciar sesión</button>'
      : '¿Aún no tienes cuenta? <button class="auth-text-button" type="button" data-auth-mode="signup">Crear cuenta</button>';
    if (mode !== 'recovery') showAuthMessage(message, kind);
    else showAuthMessage(message, kind);
  }
  function formatDate(value) {
    if (!value) return 'Sin fecha límite';
    const [year, month, day] = String(value).slice(0, 10).split('-').map(Number);
    return dateFormat.format(new Date(year, month - 1, day));
  }
  function setDateHeading() {
    const now = new Date();
    $('#today-label').textContent = new Intl.DateTimeFormat('es', { weekday: 'long', day: 'numeric', month: 'long' }).format(now);
    const hour = now.getHours();
    $('#greeting').textContent = hour < 12 ? 'Buen día 👋' : hour < 19 ? 'Buenas tardes 👋' : 'Buenas noches 👋';
  }
  function applyTheme(theme) {
    currentTheme = theme === 'dark' ? 'dark' : 'light';
    document.body.classList.toggle('dark', currentTheme === 'dark');
    if (currentUser && activeView === 'dashboard') drawChart();
  }
  function accountCache(userId = currentUser?.id) {
    if (!userId) return null;
    const cache = safeRead(userDataKey(userId));
    return cache && Array.isArray(cache.tasks) && Array.isArray(cache.transactions) ? cache : null;
  }
  function saveAccountCache() {
    if (!currentUser) return false;
    const prior = accountCache() || {};
    const ok = safeWrite(userDataKey(currentUser.id), {
      tasks: state.tasks,
      transactions: state.transactions,
      theme: currentTheme,
      legacyMigrationStatus: prior.legacyMigrationStatus || 'none',
      savedAt: new Date().toISOString()
    });
    if (!ok) showToast('No se pudo guardar la copia local. La sincronización puede seguir, pero revisa el espacio del navegador.');
    return ok;
  }
  function saveOutbox() {
    if (!currentUser) return false;
    const ok = safeWrite(outboxKey(currentUser.id), syncQueue);
    if (!ok) showToast('No se pudo guardar la cola de sincronización local. Mantén esta pestaña abierta e inténtalo de nuevo.');
    return ok;
  }
  function loadOutbox(userId) {
    const saved = safeRead(outboxKey(userId), []);
    const allowedTables = ['tasks', 'transactions', 'user_settings'];
    return Array.isArray(saved) ? saved.filter((item) => item && item.userId === userId && allowedTables.includes(item.table) && ['upsert', 'delete'].includes(item.action)) : [];
  }
  function addOutbox(table, action, record, id) {
    if (!currentUser) return;
    syncQueue.push({
      opId: makeId(), userId: currentUser.id, table, action, id,
      record: record ? { ...record, user_id: currentUser.id } : null
    });
    saveOutbox();
    saveAccountCache();
    setSyncStatus('Cambios guardados aquí; sincronizando…', 'pending');
    void flushOutbox();
  }
  function toDbTask(task, userId = currentUser?.id) {
    return {
      user_id: userId, id: task.id, title: task.title, priority: task.priority,
      dueDate: task.dueDate || null, completed: task.completed,
      createdAt: task.createdAt || null, updatedAt: task.updatedAt || null
    };
  }
  function fromDbTask(row) {
    return {
      id: String(row.id), title: row.title, priority: row.priority,
      dueDate: row.dueDate || '', completed: Boolean(row.completed),
      ...(row.createdAt ? { createdAt: row.createdAt } : {}),
      ...(row.updatedAt ? { updatedAt: row.updatedAt } : {})
    };
  }
  function toDbTransaction(item, userId = currentUser?.id) {
    return {
      user_id: userId, id: item.id, title: item.title, amount: Number(item.amount),
      date: item.date, type: item.type, category: item.category,
      createdAt: item.createdAt || null
    };
  }
  function fromDbTransaction(row) {
    return {
      id: String(row.id), title: row.title, amount: Number(row.amount),
      date: String(row.date).slice(0, 10), type: row.type, category: row.category,
      ...(row.createdAt ? { createdAt: new Date(row.createdAt).toISOString() } : {})
    };
  }
  function persistTask(task) { addOutbox('tasks', 'upsert', toDbTask(task), task.id); }
  function persistTransaction(item) { addOutbox('transactions', 'upsert', toDbTransaction(item), item.id); }
  function persistDelete(table, id) { addOutbox(table, 'delete', null, id); }
  function applyOutboxToState(queue) {
    for (const item of queue) {
      if (item.table === 'tasks') {
        if (item.action === 'delete') state.tasks = state.tasks.filter((x) => x.id !== item.id);
        else if (item.record) {
          const task = fromDbTask(item.record); const index = state.tasks.findIndex((x) => x.id === task.id);
          if (index < 0) state.tasks.push(task); else state.tasks[index] = task;
        }
      } else if (item.table === 'transactions') {
        if (item.action === 'delete') state.transactions = state.transactions.filter((x) => x.id !== item.id);
        else if (item.record) {
          const transaction = fromDbTransaction(item.record); const index = state.transactions.findIndex((x) => x.id === transaction.id);
          if (index < 0) state.transactions.push(transaction); else state.transactions[index] = transaction;
        }
      } else if (item.table === 'user_settings' && item.record?.theme) applyTheme(item.record.theme);
    }
  }
  async function sendOutboxItem(item) {
    if (item.action === 'upsert') {
      const onConflict = item.table === 'user_settings' ? 'user_id' : 'user_id,id';
      const { error } = await supabaseClient.from(item.table).upsert(item.record, { onConflict });
      if (error) throw error;
      return;
    }
    let request = supabaseClient.from(item.table).delete().eq('user_id', item.userId);
    if (item.table === 'user_settings') request = request.eq('user_id', item.userId);
    else request = request.eq('id', item.id);
    const { error } = await request;
    if (error) throw error;
  }
  async function flushOutbox() {
    if (!currentUser || !supabaseClient || syncRunning || !syncQueue.length) return;
    syncRunning = true;
    const ownerId = currentUser.id;
    setSyncStatus('Sincronizando cambios…', 'pending');
    try {
      while (currentUser?.id === ownerId && syncQueue.length) {
        const item = syncQueue[0];
        if (item.userId !== ownerId) { syncQueue.shift(); saveOutbox(); continue; }
        await sendOutboxItem(item);
        if (currentUser?.id !== ownerId) return;
        if (syncQueue[0]?.opId === item.opId) syncQueue.shift();
        else syncQueue = syncQueue.filter((queued) => queued.opId !== item.opId);
        saveOutbox();
        completeLegacyMigrationIfReady(ownerId);
      }
      if (currentUser?.id === ownerId) {
        saveAccountCache();
        setSyncStatus('Sincronizado', 'ok');
      }
    } catch (error) {
      if (currentUser?.id === ownerId) {
        setSyncStatus('Pendiente: no se pudo sincronizar; los cambios siguen guardados aquí.', 'error');
        showToast(`Error de sincronización: ${authErrorMessage(error)}`);
      }
    } finally {
      syncRunning = false;
      if (currentUser && currentUser.id !== ownerId && syncQueue.length) void flushOutbox();
    }
  }
  function completeLegacyMigrationIfReady(userId) {
    const cache = accountCache(userId);
    if (!cache || cache.legacyMigrationStatus !== 'pending') return;
    if (syncQueue.some((item) => item.userId === userId)) return;
    safeWrite(userDataKey(userId), { ...cache, legacyMigrationStatus: 'complete' });
    showToast('La importación local terminó y el respaldo original se conservó.');
  }
  function validateDateOnly(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
  }
  function prepareLegacySnapshot() {
    let raw;
    try { raw = localStorage.getItem(LEGACY_DATA_KEY); }
    catch { return { error: 'No se pudo leer el almacenamiento local.' }; }
    let parsed = { tasks: [], transactions: [] };
    if (raw !== null) {
      try { parsed = JSON.parse(raw); }
      catch { return { error: 'El respaldo local no contiene JSON válido. No se modificó.' }; }
      if (!parsed || !Array.isArray(parsed.tasks) || !Array.isArray(parsed.transactions)) return { error: 'La forma del respaldo local no coincide con LifeManager. No se modificó.' };
    }
    const tasks = parsed.tasks.filter(isValidTask);
    const transactions = parsed.transactions.filter(isValidTransaction);
    const invalidCount = parsed.tasks.length - tasks.length + parsed.transactions.length - transactions.length;
    const themeValue = localStorage.getItem(LEGACY_THEME_KEY);
    const theme = themeValue === 'dark' || themeValue === 'light' ? themeValue : null;
    const invalidForDatabase = tasks.some((task) => !task.title.trim() || task.title.length > 100 || (task.dueDate && !validateDateOnly(task.dueDate)) || (task.createdAt && !validateDateOnly(task.createdAt)) || (task.updatedAt && !validateDateOnly(task.updatedAt))) || transactions.some((item) => !item.title.trim() || item.title.length > 80 || Number(item.amount) > 999999999 || !validateDateOnly(item.date) || !CATEGORIES[item.type]?.includes(item.category) || (item.createdAt && !Number.isFinite(Date.parse(item.createdAt))));
    return { tasks, transactions, theme, invalidCount, invalidForDatabase, rawPresent: raw !== null };
  }
  function maybeOfferLegacyImport(userId) {
    const owner = localStorage.getItem(LEGACY_OWNER_KEY);
    if (owner && owner !== userId) return;
    const cache = accountCache(userId);
    if (cache?.legacyMigrationStatus === 'complete' || cache?.legacyMigrationStatus === 'pending') return;
    const snapshot = prepareLegacySnapshot();
    if (snapshot.error) { showToast(snapshot.error); return; }
    if (!snapshot.rawPresent && !snapshot.theme) return;
    if (!snapshot.tasks.length && !snapshot.transactions.length && !snapshot.theme && !snapshot.invalidCount) return;
    pendingLegacySnapshot = snapshot;
    $('#migration-description').textContent = `El respaldo local no está asociado a una cuenta. Si eliges copiarlo, se importará a ${currentUser.email || 'esta cuenta'}; el respaldo original permanecerá intacto.`;
    $('#migration-counts').textContent = 'La importación incluye las tareas, los movimientos financieros y la preferencia de tema que sean compatibles.';
    $('#migration-backdrop').classList.remove('hidden');
  }
  function startLegacyImport() {
    if (!currentUser || !pendingLegacySnapshot) return;
    const snapshot = pendingLegacySnapshot;
    if (snapshot.invalidForDatabase) {
      showToast('Hay datos que no cumplen el esquema actual. El respaldo original quedó intacto; corrige esos registros antes de importarlos.');
      return;
    }
    const userId = currentUser.id;
    const cache = accountCache(userId) || { tasks: [], transactions: [], theme: currentTheme };
    const queued = [];
    snapshot.tasks.forEach((task) => queued.push({ opId: makeId(), userId, table: 'tasks', action: 'upsert', id: task.id, record: toDbTask(task, userId) }));
    snapshot.transactions.forEach((item) => queued.push({ opId: makeId(), userId, table: 'transactions', action: 'upsert', id: item.id, record: toDbTransaction(item, userId) }));
    if (snapshot.theme) queued.push({ opId: makeId(), userId, table: 'user_settings', action: 'upsert', id: userId, record: { user_id: userId, theme: snapshot.theme } });
    if (!queued.length) {
      localStorage.setItem(LEGACY_OWNER_KEY, userId);
      safeWrite(userDataKey(userId), { ...cache, legacyMigrationStatus: 'complete' });
      $('#migration-backdrop').classList.add('hidden'); pendingLegacySnapshot = null;
      showToast(snapshot.invalidCount ? 'No había registros compatibles para importar. El respaldo original se conservó.' : 'No había datos que importar; el respaldo original se conservó.');
      return;
    }
    const priorQueue = syncQueue;
    syncQueue = [...priorQueue, ...queued];
    if (!saveOutbox()) {
      syncQueue = priorQueue;
      showToast('No se pudo guardar la cola local. La importación no comenzó y el respaldo original sigue intacto.');
      return;
    }
    localStorage.setItem(LEGACY_OWNER_KEY, userId);
    state.tasks = [...state.tasks.filter((task) => !snapshot.tasks.some((old) => old.id === task.id)), ...snapshot.tasks];
    state.transactions = [...state.transactions.filter((item) => !snapshot.transactions.some((old) => old.id === item.id)), ...snapshot.transactions];
    if (snapshot.theme) applyTheme(snapshot.theme);
    safeWrite(userDataKey(userId), {
      ...cache, tasks: state.tasks, transactions: state.transactions, theme: currentTheme,
      legacyMigrationStatus: 'pending', savedAt: new Date().toISOString()
    });
    $('#migration-backdrop').classList.add('hidden'); pendingLegacySnapshot = null;
    renderAll();
    showToast('Importación iniciada. El respaldo original no se borró.');
    void flushOutbox();
  }
  function mapRemoteError(error) {
    const message = String(error?.message || error || '').toLowerCase();
    if (/fetch|network|failed to fetch|load failed|networkerror/.test(message)) return 'Sin conexión con Supabase. Se conserva la copia local.';
    if (/permission|row-level security|42501/.test(message)) return 'Supabase rechazó el acceso. Comprueba la sesión y las políticas RLS.';
    if (/check constraint|invalid input|22p02|23514/.test(message)) return 'Un registro no coincide con el esquema de Supabase. Se conserva localmente para poder corregirlo.';
    return error?.message || 'No se pudieron cargar los datos de Supabase.';
  }
  async function loadRemoteAccount(userId) {
    const [tasksResult, transactionsResult, settingsResult] = await Promise.all([
      supabaseClient.from('tasks').select('*').eq('user_id', userId),
      supabaseClient.from('transactions').select('*').eq('user_id', userId),
      supabaseClient.from('user_settings').select('*').eq('user_id', userId).maybeSingle()
    ]);
    if (tasksResult.error) throw tasksResult.error;
    if (transactionsResult.error) throw transactionsResult.error;
    if (settingsResult.error) throw settingsResult.error;
    return {
      tasks: (tasksResult.data || []).map(fromDbTask),
      transactions: (transactionsResult.data || []).map(fromDbTransaction),
      theme: settingsResult.data?.theme === 'dark' ? 'dark' : settingsResult.data?.theme === 'light' ? 'light' : null
    };
  }
  async function activateUser(user, transition) {
    currentUser = user;
    loadingUserId = user.id;
    state = { tasks: [], transactions: [] };
    syncQueue = loadOutbox(user.id);
    const cache = accountCache(user.id);
    if (cache) {
      state = { tasks: cache.tasks.filter(isValidTask), transactions: cache.transactions.filter(isValidTransaction) };
      currentTheme = cache.theme === 'dark' ? 'dark' : 'light';
    } else currentTheme = 'light';
    applyTheme(currentTheme);
    // Oculta la cuenta anterior mientras se cargan los datos de la cuenta nueva.
    $('#app-shell').classList.add('hidden');
    $('#auth-shell').classList.remove('hidden');
    showAuthMessage('Cargando los datos de esta cuenta…', 'info');
    setSyncStatus('Cargando datos de tu cuenta…', 'pending');
    $('#profile-email').textContent = user.email || 'Cuenta LifeManager';
    setDateHeading();
    try {
      const remote = await loadRemoteAccount(user.id);
      if (transition !== authTransition || currentUser?.id !== user.id) return;
      state = { tasks: remote.tasks, transactions: remote.transactions };
      if (remote.theme) currentTheme = remote.theme;
      applyOutboxToState(syncQueue);
      applyTheme(currentTheme);
      saveAccountCache();
      setSyncStatus(syncQueue.length ? 'Cambios pendientes de sincronizar.' : 'Sincronizado', syncQueue.length ? 'pending' : 'ok');
    } catch (error) {
      if (transition !== authTransition || currentUser?.id !== user.id) return;
      applyOutboxToState(syncQueue);
      setSyncStatus(mapRemoteError(error), 'error');
      showToast(mapRemoteError(error));
    }
    if (transition !== authTransition || currentUser?.id !== user.id) return;
    $('#auth-shell').classList.add('hidden');
    $('#app-shell').classList.remove('hidden');
    navigate(location.hash.replace('#', '') || 'dashboard');
    renderAll();
    loadingUserId = null;
    if (syncQueue.length) void flushOutbox();
    maybeOfferLegacyImport(user.id);
    if (pendingLegacySnapshot?.invalidCount) showToast('Algunos registros no pasan la validación local y permanecerán en el respaldo original.');
  }
  async function handleSession(session) {
    const user = session?.user || null;
    if (!user) {
      if (currentUser) {
        authTransition++;
        currentUser = null; loadingUserId = null; syncQueue = [];
        state = { tasks: [], transactions: [] };
        applyTheme('light');
        $('#app-shell').classList.add('hidden');
        $('#auth-shell').classList.remove('hidden');
        if (!passwordRecoveryPending) showAuthMode('login');
        setSyncStatus('');
      }
      return;
    }
    if (currentUser?.id === user.id && loadingUserId === user.id) return;
    if (currentUser?.id === user.id && !loadingUserId) return;
    const transition = ++authTransition;
    await activateUser(user, transition);
  }
  function navigate(view) {
    activeView = ['dashboard', 'tasks', 'finances'].includes(view) ? view : 'dashboard';
    $$('.view').forEach((section) => section.classList.toggle('hidden', section.id !== `${activeView}-view`));
    $$('.nav-link').forEach((link) => link.classList.toggle('active', link.dataset.view === activeView));
    $('#breadcrumb-current').textContent = { dashboard: 'Resumen', tasks: 'Tareas', finances: 'Finanzas' }[activeView];
    $('#sidebar').classList.remove('open');
    if (activeView === 'finances') renderFinances();
    if (activeView === 'tasks') renderTasks();
    if (location.hash !== `#${activeView}`) history.replaceState(null, '', `#${activeView}`);
  }
  function openModal(type, item = null) {
    const taskMode = type === 'task';
    editingTaskId = taskMode && item ? item.id : null;
    editingTransactionId = !taskMode && item ? item.id : null;
    $('#task-form').classList.toggle('hidden', !taskMode);
    $('#transaction-form').classList.toggle('hidden', taskMode);
    $('#modal-title').textContent = taskMode ? (item ? 'Editar tarea' : 'Nueva tarea') : (item ? 'Editar movimiento' : 'Nuevo movimiento');
    $('#modal-eyebrow').textContent = taskMode ? 'ORGANIZA TU TIEMPO' : 'CUIDA DE TU TRANQUILIDAD';
    if (taskMode) {
      $('#task-title').value = item?.title ?? ''; $('#task-priority').value = item?.priority ?? 'medium'; $('#task-due').value = item?.dueDate ?? '';
      $('#task-form').querySelector('[type="submit"]').textContent = item ? 'Guardar cambios' : 'Guardar tarea';
    } else {
      const form = $('#transaction-form'); form.reset();
      form.elements.type.value = item?.type ?? 'income'; $('#transaction-title').value = item?.title ?? '';
      $('#transaction-amount').value = item?.amount ?? ''; $('#transaction-date').value = item?.date ?? todayISO();
      fillCategories(item?.type ?? 'income', item?.category);
      form.querySelector('[type="submit"]').textContent = item ? 'Guardar cambios' : 'Guardar movimiento';
    }
    $('#modal-backdrop').classList.remove('hidden');
    setTimeout(() => (taskMode ? $('#task-title') : $('#transaction-title')).focus(), 30);
  }
  function closeModal() { $('#modal-backdrop').classList.add('hidden'); editingTaskId = null; editingTransactionId = null; }
  function fillCategories(type, selected = '') {
    const select = $('#transaction-category');
    select.innerHTML = CATEGORIES[type].map((category) => `<option value="${escapeHTML(category)}">${escapeHTML(category)}</option>`).join('');
    if (selected && CATEGORIES[type].includes(selected)) select.value = selected;
  }
  function renderAll() { renderDashboard(); renderTasks(); renderFinances(); }
  function taskCounts() {
    const pending = state.tasks.filter((task) => !task.completed).length;
    const completed = state.tasks.length - pending;
    const overdue = state.tasks.filter((task) => !task.completed && task.dueDate && task.dueDate < todayISO()).length;
    return { pending, completed, overdue, total: state.tasks.length };
  }
  function getPeriodTransactions(period) {
    const now = new Date(); const start = new Date(now.getFullYear(), now.getMonth(), 1);
    if (period === 'last-month') { start.setMonth(start.getMonth() - 1); const end = new Date(now.getFullYear(), now.getMonth(), 1); return state.transactions.filter((item) => { const d = new Date(`${item.date}T00:00:00`); return d >= start && d < end; }); }
    if (period === 'month') return state.transactions.filter((item) => { const d = new Date(`${item.date}T00:00:00`); return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth(); });
    if (period === 'all') return [...state.transactions];
    const months = Number(period);
    if (Number.isFinite(months)) { start.setMonth(start.getMonth() - months + 1); return state.transactions.filter((item) => new Date(`${item.date}T00:00:00`) >= start); }
    return [];
  }
  function sums(items) {
    const income = items.filter((item) => item.type === 'income').reduce((sum, item) => sum + Number(item.amount), 0);
    const expense = items.filter((item) => item.type === 'expense').reduce((sum, item) => sum + Number(item.amount), 0);
    return { income, expense, balance: income - expense };
  }
  function renderDashboard() {
    const counts = taskCounts(); const filtered = getPeriodTransactions($('#dashboard-period').value); const totals = sums(filtered);
    $('#stat-pending').textContent = counts.pending; $('#stat-completed-copy').textContent = `${counts.completed} completadas`;
    $('#stat-income').textContent = currency.format(totals.income); $('#stat-expense').textContent = currency.format(totals.expense); $('#stat-balance').textContent = currency.format(totals.balance);
    $('#stat-income-count').textContent = `${filtered.filter((x) => x.type === 'income').length} movimientos`;
    $('#stat-expense-count').textContent = `${filtered.filter((x) => x.type === 'expense').length} movimientos`;
    $('#nav-task-count').textContent = counts.pending;
    const donePercent = counts.total ? Math.round(counts.completed / counts.total * 100) : 0;
    $('#progress-percent').textContent = `${donePercent}%`; $('#progress-pending').textContent = counts.pending; $('#progress-completed').textContent = counts.completed; $('#progress-overdue').textContent = counts.overdue;
    $('#progress-ring').style.background = `conic-gradient(#796dd4 ${donePercent * 3.6}deg,#f0eff5 ${donePercent * 3.6}deg)`;
    const nextTasks = [...state.tasks].filter((task) => !task.completed).sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999')).slice(0, 4);
    $('#dashboard-task-list').innerHTML = nextTasks.length ? nextTasks.map((task) => `<div class="mini-task"><button class="check-button" data-complete="${escapeHTML(task.id)}" aria-label="Completar ${escapeHTML(task.title)}"></button><div class="mini-task-copy"><strong>${escapeHTML(task.title)}</strong><small>${task.dueDate ? `Límite: ${escapeHTML(formatDate(task.dueDate))}` : 'Sin fecha límite'}</small></div><span class="priority-mark priority-${task.priority}" title="Prioridad ${PRIORITIES[task.priority]}"></span></div>`).join('') : '<div class="empty-state"><strong>Todo en calma por aquí</strong><p>Crea una tarea para dar tu siguiente paso.</p></div>';
    const activity = [
      ...state.transactions.map((item) => ({ kind: item.type, date: item.date, label: item.title, amount: Number(item.amount) })),
      ...state.tasks.map((item) => ({ kind: 'task', date: item.updatedAt || item.createdAt || todayISO(), label: item.completed ? `Completaste: ${item.title}` : `Tarea creada: ${item.title}` }))
    ].sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 5);
    $('#activity-list').innerHTML = activity.length ? activity.map((item) => `<div class="activity-item"><span class="activity-symbol ${item.kind}">${item.kind === 'income' ? '↘' : item.kind === 'expense' ? '↗' : '✓'}</span><div class="activity-copy"><strong>${escapeHTML(item.label)}</strong><small>${escapeHTML(formatDate(item.date))}</small></div>${item.amount ? `<span class="activity-amount ${item.kind === 'income' ? 'positive' : 'negative'}">${item.kind === 'income' ? '+' : '−'}${currency.format(item.amount)}</span>` : ''}</div>`).join('') : '<div class="empty-state"><strong>Tu actividad aparecerá aquí</strong><p>Registra una tarea o movimiento para comenzar.</p></div>';
    drawChart();
  }
  function renderTasks() {
    const pending = state.tasks.filter((x) => !x.completed).length; const completed = state.tasks.length - pending;
    $('#filter-all-count').textContent = state.tasks.length; $('#filter-pending-count').textContent = pending; $('#filter-completed-count').textContent = completed;
    const priority = $('#priority-filter').value;
    let tasks = state.tasks.filter((task) => statusFilter === 'all' || (statusFilter === 'completed' ? task.completed : !task.completed));
    if (priority !== 'all') tasks = tasks.filter((task) => task.priority === priority);
    const sort = $('#task-sort').value;
    tasks.sort((a, b) => sort === 'newest' ? (b.createdAt || '').localeCompare(a.createdAt || '') : sort === 'priority' ? ['high', 'medium', 'low'].indexOf(a.priority) - ['high', 'medium', 'low'].indexOf(b.priority) : (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
    $('#task-list').innerHTML = tasks.length ? tasks.map((task) => {
      const overdue = !task.completed && task.dueDate && task.dueDate < todayISO();
      return `<article class="task-row ${task.completed ? 'completed' : ''}"><button class="check-button ${task.completed ? 'done' : ''}" data-complete="${escapeHTML(task.id)}" aria-label="${task.completed ? 'Marcar pendiente' : 'Completar'} ${escapeHTML(task.title)}">${task.completed ? '✓' : ''}</button><div class="task-row-main"><div class="task-row-title">${escapeHTML(task.title)}</div><div class="task-row-meta"><span class="priority-pill"><i class="priority-mark priority-${task.priority}"></i>Prioridad ${PRIORITIES[task.priority]}</span><span class="${overdue ? 'due-overdue' : ''}">${task.dueDate ? `◷ ${escapeHTML(formatDate(task.dueDate))}${overdue ? ' · Vencida' : ''}` : '◷ Sin fecha límite'}</span></div></div><div class="task-row-actions"><button class="row-action" data-edit-task="${escapeHTML(task.id)}" aria-label="Editar tarea">✎</button><button class="row-action delete" data-delete-task="${escapeHTML(task.id)}" aria-label="Eliminar tarea">⌫</button></div></article>`;
    }).join('') : '<div class="empty-state"><span class="empty-icon">☑</span><strong>No hay tareas en esta vista</strong><p>Prueba otro filtro o crea una nueva tarea.</p></div>';
  }
  function renderFinances() {
    const items = getPeriodTransactions($('#finance-period').value); const totals = sums(items);
    $('#finance-income').textContent = currency.format(totals.income); $('#finance-expense').textContent = currency.format(totals.expense); $('#finance-balance').textContent = currency.format(totals.balance);
    $('#transaction-subtitle').textContent = `${items.length} movimiento${items.length === 1 ? '' : 's'} en el período seleccionado`;
    const allCategories = [...new Set(state.transactions.map((x) => x.category).filter(Boolean))].sort(); const categorySelect = $('#transaction-category-filter'); const oldValue = categorySelect.value;
    categorySelect.innerHTML = '<option value="all">Todas las categorías</option>' + allCategories.map((x) => `<option value="${escapeHTML(x)}">${escapeHTML(x)}</option>`).join('');
    if (allCategories.includes(oldValue)) categorySelect.value = oldValue;
    const type = $('#transaction-type-filter').value; const category = categorySelect.value;
    const visible = items.filter((x) => (type === 'all' || x.type === type) && (category === 'all' || x.category === category)).sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''));
    $('#transaction-list').innerHTML = visible.map((item) => `<tr><td><div class="transaction-name"><span class="activity-symbol ${item.type}">${item.type === 'income' ? '↘' : '↗'}</span><strong>${escapeHTML(item.title)}</strong></div></td><td><span class="transaction-category">${escapeHTML(item.category)}</span></td><td>${escapeHTML(formatDate(item.date))}</td><td class="align-right amount-cell ${item.type}">${item.type === 'income' ? '+' : '−'}${currency.format(Number(item.amount))}</td><td class="row-actions-cell"><button class="row-action" data-edit-transaction="${escapeHTML(item.id)}" aria-label="Editar movimiento">✎</button><button class="row-action delete" data-delete-transaction="${escapeHTML(item.id)}" aria-label="Eliminar movimiento">⌫</button></td></tr>`).join('');
    $('#transaction-empty').classList.toggle('hidden', visible.length !== 0);
    $('.transaction-table-wrap').classList.toggle('hidden', visible.length === 0);
  }
  function drawChart() {
    const canvas = $('#finance-chart'); const rect = canvas.getBoundingClientRect(); if (!rect.width || !rect.height) return;
    const ratio = window.devicePixelRatio || 1; canvas.width = Math.round(rect.width * ratio); canvas.height = Math.round(rect.height * ratio);
    const ctx = canvas.getContext('2d'); ctx.scale(ratio, ratio);
    const width = rect.width; const height = rect.height; const left = 28; const right = 8; const top = 9; const bottom = 22; const plotH = height - top - bottom; const plotW = width - left - right;
    const months = Number($('#dashboard-period').value); const count = Number.isFinite(months) ? months : 6; const now = new Date();
    const data = Array.from({ length: count }, (_, offset) => { const d = new Date(now.getFullYear(), now.getMonth() - count + 1 + offset, 1); const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; const bucket = state.transactions.filter((x) => x.date?.startsWith(key)); const s = sums(bucket); return { label: new Intl.DateTimeFormat('es', { month: count > 6 ? 'narrow' : 'short' }).format(d), income: s.income, expense: s.expense }; });
    const max = Math.max(100, ...data.flatMap((x) => [x.income, x.expense])); const roundedMax = Math.ceil(max / (max < 1000 ? 100 : 500)) * (max < 1000 ? 100 : 500);
    ctx.clearRect(0, 0, width, height); ctx.font = '8px DM Sans, sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (let i = 0; i <= 3; i++) { const y = top + plotH * i / 3; ctx.strokeStyle = '#f0f0f3'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(width - right, y); ctx.stroke(); ctx.fillStyle = '#aaaab3'; ctx.fillText(i === 0 ? currency.format(roundedMax).replace('.00', '') : i === 3 ? '$0' : currency.format(roundedMax * (3 - i) / 3).replace('.00', ''), left - 6, y); }
    const groupWidth = plotW / count; const barW = Math.max(3, Math.min(12, groupWidth * .23));
    data.forEach((item, i) => { const center = left + groupWidth * (i + .5); const incomeH = plotH * item.income / roundedMax; const expenseH = plotH * item.expense / roundedMax; ctx.fillStyle = '#8277d9'; ctx.beginPath(); ctx.roundRect(center - barW - 1, top + plotH - incomeH, barW, Math.max(0, incomeH), [3, 3, 0, 0]); ctx.fill(); ctx.fillStyle = '#83c6a7'; ctx.beginPath(); ctx.roundRect(center + 1, top + plotH - expenseH, barW, Math.max(0, expenseH), [3, 3, 0, 0]); ctx.fill(); ctx.fillStyle = '#999ba5'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.fillText(item.label, center, height - 5); });
  }

  function hasSupabaseConfig() {
    const config = window.LIFEMANAGER_SUPABASE_CONFIG;
    return config && config.url === 'https://lophpjqgdxgclpqxfnpn.supabase.co' && typeof config.publishableKey === 'string' && config.publishableKey.trim() && !config.publishableKey.includes('REEMPLAZAR_CON_');
  }
  function initSupabase() {
    if (!window.supabase?.createClient) {
      $('#auth-config-warning').textContent = 'No se cargó la biblioteca de Supabase. Revisa tu conexión al CDN e inténtalo de nuevo.';
      $('#auth-config-warning').classList.remove('hidden');
      return false;
    }
    if (!hasSupabaseConfig()) {
      $('#auth-config-warning').textContent = 'Falta configurar la clave pública publishable/anon en supabase-config.js. No uses una clave service_role.';
      $('#auth-config-warning').classList.remove('hidden');
      return false;
    }
    const config = window.LIFEMANAGER_SUPABASE_CONFIG;
    supabaseClient = window.supabase.createClient(config.url, config.publishableKey, {
      auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true }
    });
    return true;
  }
  async function submitAuth(form, callback) {
    const submit = form.querySelector('[type="submit"]');
    const priorText = submit.textContent; submit.disabled = true; submit.textContent = 'Un momento…';
    try { await callback(); }
    catch (error) { showAuthMessage(authErrorMessage(error), 'error'); }
    finally { submit.disabled = false; submit.textContent = priorText; }
  }

  document.addEventListener('click', (event) => {
    const authMode = event.target.closest('[data-auth-mode]');
    if (authMode) { showAuthMode(authMode.dataset.authMode); return; }
    const link = event.target.closest('[data-view]'); if (link) { event.preventDefault(); navigate(link.dataset.view); return; }
    const complete = event.target.closest('[data-complete]');
    if (complete) {
      const task = state.tasks.find((x) => x.id === complete.dataset.complete);
      if (task) { task.completed = !task.completed; task.updatedAt = todayISO(); saveAccountCache(); renderAll(); persistTask(task); showToast(task.completed ? 'Tarea completada.' : 'Tarea pendiente.'); }
      return;
    }
    const editTask = event.target.closest('[data-edit-task]'); if (editTask) { openModal('task', state.tasks.find((x) => x.id === editTask.dataset.editTask)); return; }
    const deleteTask = event.target.closest('[data-delete-task]');
    if (deleteTask) { state.tasks = state.tasks.filter((x) => x.id !== deleteTask.dataset.deleteTask); saveAccountCache(); renderAll(); persistDelete('tasks', deleteTask.dataset.deleteTask); showToast('Tarea eliminada.'); return; }
    const editTransaction = event.target.closest('[data-edit-transaction]'); if (editTransaction) { openModal('transaction', state.transactions.find((x) => x.id === editTransaction.dataset.editTransaction)); return; }
    const deleteTransaction = event.target.closest('[data-delete-transaction]');
    if (deleteTransaction) { state.transactions = state.transactions.filter((x) => x.id !== deleteTransaction.dataset.deleteTransaction); saveAccountCache(); renderAll(); persistDelete('transactions', deleteTransaction.dataset.deleteTransaction); showToast('Movimiento eliminado.'); return; }
  });
  $('#add-task').addEventListener('click', () => openModal('task'));
  $('#quick-add').addEventListener('click', () => openModal('task'));
  $('#add-transaction').addEventListener('click', () => openModal('transaction'));
  $$('.close-modal').forEach((button) => button.addEventListener('click', closeModal));
  $('#modal-backdrop').addEventListener('click', (event) => { if (event.target === $('#modal-backdrop')) closeModal(); });
  $('#migration-later').addEventListener('click', () => {
    if (currentUser) { localStorage.setItem(LEGACY_OWNER_KEY, currentUser.id); const cache = accountCache() || { tasks: state.tasks, transactions: state.transactions, theme: currentTheme }; safeWrite(userDataKey(currentUser.id), { ...cache, legacyMigrationStatus: 'deferred' }); }
    pendingLegacySnapshot = null; $('#migration-backdrop').classList.add('hidden');
  });
  $('#migration-confirm').addEventListener('click', startLegacyImport);
  $('#migration-backdrop').addEventListener('click', (event) => { if (event.target === $('#migration-backdrop')) $('#migration-later').click(); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') { closeModal(); if (!$('#migration-backdrop').classList.contains('hidden')) $('#migration-later').click(); } });

  $('#task-form').addEventListener('submit', (event) => {
    event.preventDefault(); if (!currentUser) return;
    const title = $('#task-title').value.trim(); if (!title) { $('#task-title').focus(); showToast('Escribe un nombre para la tarea.'); return; }
    const dueDate = $('#task-due').value; if (dueDate && !validateDateOnly(dueDate)) { showToast('Revisa la fecha límite.'); return; }
    let task;
    if (editingTaskId) { task = state.tasks.find((x) => x.id === editingTaskId); Object.assign(task, { title, priority: $('#task-priority').value, dueDate, updatedAt: todayISO() }); showToast('Tarea actualizada.'); }
    else { task = { id: makeId(), title, priority: $('#task-priority').value, dueDate, completed: false, createdAt: todayISO() }; state.tasks.push(task); showToast('Tarea creada.'); }
    saveAccountCache(); closeModal(); renderAll(); persistTask(task);
  });
  $('#transaction-form').elements.type.forEach((radio) => radio.addEventListener('change', (event) => fillCategories(event.target.value)));
  $('#transaction-form').addEventListener('submit', (event) => {
    event.preventDefault(); if (!currentUser) return;
    const title = $('#transaction-title').value.trim(); const amount = Number($('#transaction-amount').value); const date = $('#transaction-date').value; const type = $('#transaction-form').elements.type.value; const category = $('#transaction-category').value;
    if (!title) { $('#transaction-title').focus(); showToast('Escribe una descripción.'); return; }
    if (!Number.isFinite(amount) || amount <= 0 || amount > 999999999) { $('#transaction-amount').focus(); showToast('La cantidad debe ser mayor que cero y no superar 999999999.'); return; }
    if (!validateDateOnly(date) || new Date(`${date}T00:00:00`) > new Date(`${todayISO()}T23:59:59`)) { $('#transaction-date').focus(); showToast('Selecciona una fecha válida, hasta hoy.'); return; }
    if (!CATEGORIES[type].includes(category)) { showToast('Selecciona una categoría válida.'); return; }
    let item;
    if (editingTransactionId) { item = state.transactions.find((x) => x.id === editingTransactionId); Object.assign(item, { title, amount: Math.round(amount * 100) / 100, date, type, category }); showToast('Movimiento actualizado.'); }
    else { item = { id: makeId(), title, amount: Math.round(amount * 100) / 100, date, type, category, createdAt: new Date().toISOString() }; state.transactions.push(item); showToast('Movimiento registrado.'); }
    saveAccountCache(); closeModal(); renderAll(); persistTransaction(item);
  });
  $('#task-status-filters').addEventListener('click', (event) => { const button = event.target.closest('[data-filter]'); if (!button) return; statusFilter = button.dataset.filter; $$('#task-status-filters .filter-tab').forEach((tab) => tab.classList.toggle('active', tab === button)); renderTasks(); });
  $('#priority-filter').addEventListener('change', renderTasks); $('#task-sort').addEventListener('change', renderTasks);
  $('#finance-period').addEventListener('change', renderFinances); $('#transaction-type-filter').addEventListener('change', renderFinances); $('#transaction-category-filter').addEventListener('change', renderFinances);
  $('#dashboard-period').addEventListener('change', renderDashboard);
  $('#mobile-menu').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
  $('#theme-toggle').addEventListener('click', () => {
    if (!currentUser) return;
    applyTheme(currentTheme === 'dark' ? 'light' : 'dark');
    const record = { user_id: currentUser.id, theme: currentTheme };
    saveAccountCache(); addOutbox('user_settings', 'upsert', record, currentUser.id);
  });
  $('#sign-out').addEventListener('click', async () => {
    if (!supabaseClient) return;
    const { error } = await supabaseClient.auth.signOut({ scope: 'local' });
    if (error) showToast(`No se pudo cerrar la sesión en Supabase: ${authErrorMessage(error)}`);
  });
  window.addEventListener('online', () => { if (syncQueue.length) void flushOutbox(); });
  window.addEventListener('resize', () => { if (activeView === 'dashboard' && currentUser) drawChart(); });

  $('#login-form').addEventListener('submit', (event) => {
    event.preventDefault(); const form = event.currentTarget;
    void submitAuth(form, async () => {
      if (!supabaseClient) throw new Error('La conexión a Supabase todavía no está configurada.');
      const { error } = await supabaseClient.auth.signInWithPassword({ email: $('#login-email').value.trim(), password: $('#login-password').value });
      if (error) throw error;
      showAuthMessage('Sesión iniciada. Cargando tus datos…', 'success');
    });
  });
  $('#signup-form').addEventListener('submit', (event) => {
    event.preventDefault(); const form = event.currentTarget;
    void submitAuth(form, async () => {
      if (!supabaseClient) throw new Error('La conexión a Supabase todavía no está configurada.');
      const password = $('#signup-password').value;
      if (password !== $('#signup-confirm-password').value) throw new Error('Las contraseñas no coinciden.');
      const { data, error } = await supabaseClient.auth.signUp({
        email: $('#signup-email').value.trim(), password,
        options: { emailRedirectTo: `${location.origin}${location.pathname}` }
      });
      if (error) throw error;
      if (!data.session) showAuthMessage('Cuenta creada. Revisa tu correo y confirma la dirección para iniciar sesión.', 'success');
      else showAuthMessage('Cuenta creada. Cargando tu espacio…', 'success');
    });
  });
  $('#forgot-form').addEventListener('submit', (event) => {
    event.preventDefault(); const form = event.currentTarget;
    void submitAuth(form, async () => {
      if (!supabaseClient) throw new Error('La conexión a Supabase todavía no está configurada.');
      const { error } = await supabaseClient.auth.resetPasswordForEmail($('#forgot-email').value.trim(), { redirectTo: `${location.origin}${location.pathname}` });
      if (error) throw error;
      showAuthMessage('Si existe una cuenta para ese correo, Supabase enviará un enlace de recuperación.', 'success');
    });
  });
  $('#recovery-form').addEventListener('submit', (event) => {
    event.preventDefault(); const form = event.currentTarget;
    void submitAuth(form, async () => {
      const password = $('#recovery-password').value;
      if (password !== $('#recovery-confirm-password').value) throw new Error('Las contraseñas no coinciden.');
      const { error } = await supabaseClient.auth.updateUser({ password });
      if (error) throw error;
      passwordRecoveryPending = false;
      showAuthMode('login', 'Tu contraseña se actualizó. Ya puedes iniciar sesión.', 'success');
    });
  });

  if (initSupabase()) {
    supabaseClient.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        passwordRecoveryPending = true;
        authTransition++;
        currentUser = null; state = { tasks: [], transactions: [] }; syncQueue = [];
        $('#app-shell').classList.add('hidden'); $('#auth-shell').classList.remove('hidden');
        showAuthMode('recovery', 'Verifica tu nueva contraseña antes de guardarla.', 'info');
        return;
      }
      if (passwordRecoveryPending && event === 'INITIAL_SESSION') return;
      void handleSession(session);
    });
    supabaseClient.auth.getSession().then(({ data, error }) => {
      if (error) {
        showAuthMessage(`No se pudo restaurar la sesión: ${authErrorMessage(error)}`, 'error');
        return;
      }
      if (passwordRecoveryPending) showAuthMode('recovery', 'Verifica tu nueva contraseña antes de guardarla.', 'info');
      else void handleSession(data.session);
    }).catch((error) => showAuthMessage(`No se pudo conectar con Supabase: ${authErrorMessage(error)}`, 'error'));
  }
})();

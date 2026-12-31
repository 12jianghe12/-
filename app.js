(function () {
  'use strict';

  const API_BASE = '/api';
  const SESSION_KEY = 'hz_appointment_session_v1';
  const FILTERS = ['全部', '待审核', '已通过', '已转入', '已驳回', '已取消'];
  const FILTER_LABELS = { '全部': '全部', '待审核': '待审核', '已通过': '已通过', '已转入': '待核对', '已驳回': '未通过', '已取消': '已取消' };
  const STATUS_CLASS = {
    '待审核': 'status-pending',
    '已通过': 'status-approved',
    '已转入': 'status-converted',
    '已驳回': 'status-rejected',
    '已取消': 'status-cancelled'
  };

  const state = {
    token: null,
    user: null,
    goods: [],
    appointments: [],
    filter: '全部',
    attachments: [],
    toastTimer: null,
    busy: false,
    polling: false,
    lastSignature: '',
    trackedNo: null
  };

  const els = {};

  document.addEventListener('DOMContentLoaded', init);

  async function init() {
    cache();
    bind();
    els.footerYear.textContent = new Date().getFullYear();
    setDefaultExpectedTime();

    restoreSession();
    await Promise.all([checkHealth(), loadOptions()]);
    if (state.token) {
      showWorkspace();
      await loadAppointments();
    } else {
      showLogin();
    }
  }

  function cache() {
    const ids = [
      'serviceBadge', 'sessionArea', 'loginView', 'workspace', 'authLoginTab', 'authRegisterTab', 'authHeading', 'authDesc',
      'loginForm', 'loginPhone', 'loginPassword', 'loginError', 'loginSubmit', 'registerForm', 'registerCompany',
      'registerContact', 'registerPhone', 'registerPassword', 'registerConfirm', 'registerLegacyNo', 'registerError', 'registerSubmit',
      'statusBanner', 'welcomeTitle', 'welcomeSub', 'refreshBtn', 'logoutBtn',
      'bookingForm', 'goodsName', 'unit', 'quantity', 'expectedAt', 'partnerName', 'partnerLabel',
      'vehiclePlate', 'driverName', 'driverPhone', 'permitNo', 'remark', 'attachments', 'attachmentPreview',
      'bookingError', 'bookingSubmit', 'filterRow', 'appointmentList', 'appointmentTotal', 'toast', 'footerYear'
    ];
    ids.forEach(id => { els[id] = document.getElementById(id); });
  }

  function bind() {
    els.loginForm.addEventListener('submit', handleLogin);
    els.registerForm.addEventListener('submit', handleRegister);
    els.authLoginTab.addEventListener('click', () => setAuthMode('login'));
    els.authRegisterTab.addEventListener('click', () => setAuthMode('register'));
    els.bookingForm.addEventListener('submit', handleBooking);
    els.goodsName.addEventListener('change', syncUnit);
    els.bookingForm.querySelectorAll('input[name="direction"]').forEach(r => r.addEventListener('change', updateDirectionCopy));
    els.attachments.addEventListener('change', handleFiles);
    els.attachmentPreview.addEventListener('click', removeAttachment);
    els.filterRow.addEventListener('click', e => {
      const btn = e.target.closest('[data-filter]');
      if (!btn) return;
      state.filter = btn.dataset.filter;
      renderFilters();
      renderAppointments();
    });
    els.appointmentList.addEventListener('click', e => {
      const btn = e.target.closest('[data-cancel-no]');
      if (btn) cancelAppointment(btn.dataset.cancelNo, btn);
    });
    els.refreshBtn.addEventListener('click', refresh);
    els.logoutBtn.addEventListener('click', logout);
    [els.loginForm, els.registerForm, els.bookingForm].forEach(form => form.addEventListener('input', hideFormErrors));
    window.addEventListener('focus', pollAppointments);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && state.token) pollAppointments(); });
  }

  // ------------------------------------------------------------------ API
  async function api(path, options) {
    options = options || {};
    const headers = { 'Content-Type': 'application/json' };
    if (state.token && options.auth !== false) headers.Authorization = 'Bearer ' + state.token;
    let response;
    try {
      response = await fetch(API_BASE + path, {
        method: options.method || 'GET',
        headers: headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined
      });
    } catch (e) {
      throw new Error('无法连接申报服务，请确认出入库申报系统服务已启动。');
    }
    let data = null;
    try { data = await response.json(); } catch (e) { data = null; }
    if (!response.ok) {
      const error = new Error((data && data.error) || ('请求失败（' + response.status + '）'));
      error.status = response.status;
      throw error;
    }
    return data || {};
  }

  async function checkHealth() {
    try {
      const data = await api('/health', { auth: false });
      els.serviceBadge.classList.remove('offline');
      els.serviceBadge.querySelector('span').textContent = data.ok ? '申报服务运行中' : '申报服务异常';
    } catch (e) {
      els.serviceBadge.classList.add('offline');
      els.serviceBadge.querySelector('span').textContent = '申报服务未连接';
    }
  }

  async function loadOptions() {
    try {
      const data = await api('/options', { auth: false });
      state.goods = data.goods || [];
      els.goodsName.innerHTML = '<option value="">请选择危险品</option>' + state.goods.map(g =>
        '<option value="' + esc(g.name) + '" data-unit="' + esc(g.unit || '') + '">' + esc(g.name) + ' · ' + esc(g.category || '') + '</option>'
      ).join('');
      syncUnit();
    } catch (e) {
      els.goodsName.innerHTML = '<option value="">物品列表加载失败，请刷新重试</option>';
      toast(e.message, 'error');
    }
  }

  // ------------------------------------------------------------------ Session
  function restoreSession() {
    try {
      const saved = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
      if (saved && saved.token) {
        state.token = saved.token;
        state.user = saved.user || {};
      }
    } catch (e) { /* ignore corrupt storage */ }
  }

  function saveSession() {
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify({ token: state.token, user: state.user }));
    } catch (e) { /* storage may be blocked */ }
  }

  function clearSession() {
    stopPolling();
    state.token = null;
    state.user = null;
    state.appointments = [];
    state.filter = '全部';
    state.lastSignature = '';
    state.trackedNo = null;
    try { localStorage.removeItem(SESSION_KEY); } catch (e) { /* ignore */ }
  }

  function showLogin() {
    stopPolling();
    els.workspace.hidden = true;
    els.loginView.hidden = false;
    els.sessionArea.innerHTML = '';
    hideError(els.loginError);
    hideError(els.registerError);
    setAuthMode('login');
  }

  function showWorkspace() {
    els.loginView.hidden = true;
    els.workspace.hidden = false;
    const u = state.user || {};
    const name = u.contactName || '访客';
    els.welcomeTitle.textContent = '您好，' + name;
    els.welcomeSub.textContent = [u.companyName, u.phone].filter(Boolean).join(' · ') ||
      '在这里新建申报，或查看你的申报进度。';
    els.sessionArea.innerHTML = '<div class="session-chip"><span class="session-avatar">' + esc((name || '访').slice(0, 1)) +
      '</span><div><b>' + esc(name) + '</b><small>' + esc(u.companyName || '企业用户') + '</small></div></div>';
    startPolling();
  }

  function setAuthMode(mode) {
    const register = mode === 'register';
    els.loginForm.hidden = register;
    els.registerForm.hidden = !register;
    els.authLoginTab.classList.toggle('active', !register);
    els.authRegisterTab.classList.toggle('active', register);
    els.authLoginTab.setAttribute('aria-selected', String(!register));
    els.authRegisterTab.setAttribute('aria-selected', String(register));
    els.authHeading.textContent = register ? '注册企业用户账号' : '企业用户登录';
    els.authDesc.textContent = register
      ? '填写企业、联系人和手机号，设置登录密码。已有旧版无密码账号时，再填写一条原申报编号即可激活并保留历史申报。'
      : '使用已注册的手机号和密码登录，查看自己的申报进度。';
    hideError(els.loginError);
    hideError(els.registerError);
  }

  function applySession(data) {
    state.token = data.token;
    state.user = data.user || {};
    state.filter = '全部';
    state.lastSignature = '';
    state.trackedNo = null;
    saveSession();
    showWorkspace();
  }

  async function handleLogin(evt) {
    evt.preventDefault();
    hideError(els.loginError);
    const phone = els.loginPhone.value.trim();
    const password = els.loginPassword.value;
    if (!phone) return loginError('请输入手机号');
    if (!/^[0-9+\-\s()]{6,20}$/.test(phone)) return loginError('请输入正确的手机号');
    const normalizedPhone = phone.replace(/\D/g, '');
    if (normalizedPhone.length < 6) return loginError('请输入正确的手机号');
    if (!password) return loginError('请输入密码');

    setBusy(els.loginSubmit, true, '正在登录…');
    try {
      const data = await api('/auth/login', {
        method: 'POST', auth: false,
        body: { phone: normalizedPhone, password: password }
      });
      applySession(data);
      els.loginForm.reset();
      await loadAppointments();
      toast('登录成功，已进入申报中心。');
    } catch (e) {
      loginError(e.message);
    } finally {
      setBusy(els.loginSubmit, false, '<span>登录申报中心</span><b>→</b>');
    }
  }

  async function handleRegister(evt) {
    evt.preventDefault();
    hideError(els.registerError);
    const company = els.registerCompany.value.trim();
    const contact = els.registerContact.value.trim();
    const phone = els.registerPhone.value.trim();
    const normalizedPhone = phone.replace(/\D/g, '');
    const password = els.registerPassword.value;
    const confirm = els.registerConfirm.value;
    const appointmentNo = els.registerLegacyNo.value.trim();
    if (!company) return registerError('请输入企业名称');
    if (!contact) return registerError('请输入联系人姓名');
    if (!/^[0-9+\-\s()]{6,20}$/.test(phone) || normalizedPhone.length < 6) return registerError('请输入正确的手机号');
    if (password.length < 6) return registerError('密码至少需要 6 位');
    if (password !== confirm) return registerError('两次输入的密码不一致');
    setBusy(els.registerSubmit, true, '正在注册…');
    try {
      const data = await api('/auth/register', {
        method: 'POST', auth: false,
        body: { phone: normalizedPhone, password: password, companyName: company, contactName: contact, appointmentNo: appointmentNo }
      });
      applySession(data);
      els.registerForm.reset();
      await loadAppointments();
      toast('注册成功，已进入申报中心。');
    } catch (e) {
      registerError(e.message);
    } finally {
      setBusy(els.registerSubmit, false, '<span>注册并登录</span><b>→</b>');
    }
  }

  function loginError(message) {
    els.loginError.textContent = message;
    els.loginError.hidden = false;
    return false;
  }

  function registerError(message) {
    els.registerError.textContent = message;
    els.registerError.hidden = false;
    return false;
  }

  function logout() {
    clearSession();
    showLogin();
    toast('已退出登录。');
  }

  async function refresh() {
    if (state.busy) return;
    state.busy = true;
    els.refreshBtn.disabled = true;
    try {
      await Promise.all([checkHealth(), loadOptions(), loadAppointments()]);
      if (state.token) toast('列表已刷新。');
    } finally {
      state.busy = false;
      els.refreshBtn.disabled = false;
    }
  }

  // ------------------------------------------------------------------ Appointments
  async function loadAppointments(silent) {
    if (!state.token) return;
    if (!silent) els.appointmentList.innerHTML = '<div class="empty-state"><div class="empty-icon">…</div><b>正在加载申报记录</b></div>';
    try {
      const data = await api('/appointments');
      applyAppointments(data.appointments || [], false);
    } catch (e) {
      if (e.status === 401) {
        clearSession();
        showLogin();
        toast('登录已过期，请重新登录。', 'error');
      } else if (!silent) {
        els.appointmentList.innerHTML = '<div class="empty-state"><div class="empty-icon">!</div><b>申报列表加载失败</b><span>' + esc(e.message) + '</span></div>';
        toast(e.message, 'error');
      }
    }
  }

  function appointmentSignature(list) {
    return list.map(a => a.appointmentNo + ':' + a.status + ':' + (a.reviewNote || '') + ':' + (a.convertedOrderNo || '')).join('|');
  }

  function applyAppointments(next, fromPoll) {
    const previous = state.appointments || [];
    const oldState = {};
    previous.forEach(a => { oldState[a.appointmentNo] = a.status + '|' + (a.reviewNote || '') + '|' + (a.convertedOrderNo || ''); });
    state.appointments = next;
    const signature = appointmentSignature(next);
    const changed = signature !== state.lastSignature;
    state.lastSignature = signature;
    if (changed) {
      renderFilters();
      renderAppointments();
    }
    if (state.trackedNo) {
      const tracked = next.find(a => a.appointmentNo === state.trackedNo);
      if (tracked) renderStatusBanner(tracked);
    }
    if (fromPoll) {
      const updated = next.find(a => oldState[a.appointmentNo] && oldState[a.appointmentNo] !== a.status + '|' + (a.reviewNote || '') + '|' + (a.convertedOrderNo || ''));
      if (updated) {
        renderStatusBanner(updated);
        toast('申报状态更新：' + statusHeadline(updated));
      }
    }
  }

  function startPolling() {
    stopPolling();
    state.pollTimer = setInterval(pollAppointments, 3000);
  }

  function stopPolling() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  async function pollAppointments() {
    if (!state.token || state.busy || state.polling || document.hidden) return;
    state.polling = true;
    try {
      const data = await api('/appointments');
      applyAppointments(data.appointments || [], true);
    } catch (e) {
      if (e.status === 401) {
        clearSession();
        showLogin();
        toast('登录已过期，请重新登录。', 'error');
      }
    } finally {
      state.polling = false;
    }
  }

  function renderStatusBanner(a) {
    if (!a) return;
    let cls = 'status-banner';
    if (a.status === '已驳回') cls += ' rejected';
    else if (a.status === '已转入') cls += ' success';
    else if (a.status === '已取消') cls += ' cancelled';
    els.statusBanner.className = cls;
    els.statusBanner.hidden = false;
    const hint = a.statusHint || statusHeadline(a);
    const extra = a.status === '已转入' && a.convertedOrderNo ? ' · 内部核对单 ' + a.convertedOrderNo : '';
    els.statusBanner.innerHTML = '<div><span class="status-banner-kicker">最新申报进度</span><b>' + esc(a.appointmentNo + ' · ' + hint + extra) +
      '</b><span>' + esc(statusDetail(a)) + '</span></div><button type="button" class="link-btn" id="bannerClose">知道了</button>';
    const btn = document.getElementById('bannerClose');
    if (btn) btn.addEventListener('click', () => { els.statusBanner.hidden = true; });
  }

  function statusHeadline(a) {
    if (a.status === '待审核') return '申报已提交，等待管理员审核';
    if (a.status === '已通过') return '申报已通过，正在生成待核对单据';
    if (a.status === '已转入') return a.direction === '入库' ? '申报成功，待入库核对' : '申报成功，待出库核对';
    if (a.status === '已驳回') return '申报未通过';
    if (a.status === '已取消') return '申报已取消';
    return a.status || '';
  }

  function statusDetail(a) {
    if (a.status === '待审核') return '管理员接受后这里会自动更新为“申报成功，待入库核对”，无需重复提交。';
    if (a.status === '已通过') return '管理员已接受申报，系统正在生成内部待核对单据。';
    if (a.status === '已转入') return a.direction === '入库'
      ? '请按申报时间到厂，入库工人会按管理员选定的库位进行到厂核对。'
      : '请按申报时间到场，出库工人会核对备货并确认放置完成。';
    if (a.status === '已驳回') return a.reviewNote ? '审核意见：' + a.reviewNote : '请查看审核意见后重新提交申报。';
    if (a.status === '已取消') return '该申报已取消，如需办理请重新提交申报。';
    return '';
  }

  function statusBadge(a) {
    if (a.status === '待审核') return '待管理员审核';
    if (a.status === '已转入') return a.direction === '入库' ? '待入库核对' : '待出库核对';
    if (a.status === '已驳回') return '未通过';
    return a.status || '';
  }

  function renderFilters() {
    els.appointmentTotal.textContent = state.appointments.length + ' 条';
    els.filterRow.innerHTML = FILTERS.map(f => {
      const count = f === '全部' ? state.appointments.length : state.appointments.filter(a => a.status === f).length;
      return '<button type="button" class="filter-chip' + (state.filter === f ? ' active' : '') + '" data-filter="' + esc(f) + '">' +
        esc(FILTER_LABELS[f] || f) + '<span>' + count + '</span></button>';
    }).join('');
  }

  function renderAppointments() {
    const list = state.appointments.filter(a => state.filter === '全部' || a.status === state.filter);
    if (!state.appointments.length) {
      els.appointmentList.innerHTML = '<div class="empty-state"><div class="empty-icon">+</div><b>还没有申报记录</b><span>在左侧填写信息，提交你的第一个申报。</span></div>';
      return;
    }
    if (!list.length) {
      els.appointmentList.innerHTML = '<div class="empty-state"><div class="empty-icon">∅</div><b>暂无“' + esc(FILTER_LABELS[state.filter] || state.filter) + '”申报</b><span>可以切换其他状态查看。</span></div>';
      return;
    }
    els.appointmentList.innerHTML = list.map(appointmentCard).join('');
  }

  function appointmentCard(a) {
    const dirClass = a.direction === '入库' ? 'dir-in' : 'dir-out';
    const statusClass = STATUS_CLASS[a.status] || 'status-cancelled';
    const partnerLabel = a.direction === '入库' ? '供应商' : '领用单位';
    const details = [];
    if (a.vehiclePlate) details.push('<span>车牌 <b>' + esc(a.vehiclePlate) + '</b></span>');
    if (a.driverName) details.push('<span>司机 <b>' + esc(a.driverName) + '</b></span>');
    if (a.driverPhone) details.push('<span>司机电话 <b>' + esc(a.driverPhone) + '</b></span>');
    if (a.permitNo) details.push('<span>许可证号 <b>' + esc(a.permitNo) + '</b></span>');
    if (a.remark) details.push('<span>备注 <b>' + esc(a.remark) + '</b></span>');
    const attachmentNames = (a.attachments || []).map(x => x.fileName).filter(Boolean);
    if (attachmentNames.length) details.push('<span>附件 <b>' + esc(attachmentNames.join('、')) + '</b></span>');

    let notes = '';
    if (a.reviewNote) {
      notes += '<div class="appt-note' + (a.status === '已驳回' ? ' rejected' : '') + '">审核意见：' + esc(a.reviewNote) + '</div>';
    }
    if (a.convertedOrderNo) {
      notes += '<div class="appt-note converted">内部核对单：<b>' + esc(a.convertedOrderNo) + '</b></div>';
    }
    const cancel = a.status === '待审核'
      ? '<button type="button" class="link-danger" data-cancel-no="' + esc(a.appointmentNo) + '">取消申报</button>'
      : '';

    return '<article class="appt-card">' +
      '<div class="appt-head"><div class="appt-head-left"><span class="appt-no">' + esc(a.appointmentNo) + '</span>' +
      '<span class="badge ' + dirClass + '">' + esc(a.direction) + '申报</span></div>' +
      '<span class="status ' + statusClass + '">' + esc(statusBadge(a)) + '</span></div>' +
      '<div class="appt-progress"><b>' + esc(a.statusHint || statusHeadline(a)) + '</b><span>' + esc(statusDetail(a)) + '</span></div>' +
      '<div class="appt-goods"><strong>' + esc(a.goodsName) + '</strong><span>' + esc(formatQty(a.quantity)) + ' ' + esc(a.unit || '') + '</span></div>' +
      '<div class="appt-meta"><div><span>预计到厂</span><b>' + esc(a.expectedAt) + '</b></div>' +
      '<div><span>' + partnerLabel + '</span><b title="' + esc(a.partnerName) + '">' + esc(a.partnerName) + '</b></div></div>' +
      (details.length ? '<div class="appt-detail-line">' + details.join('') + '</div>' : '') +
      notes +
      '<div class="appt-footer"><span class="appt-created">提交于 ' + esc(a.createdAt || '刚刚') + '</span>' + cancel + '</div>' +
      '</article>';
  }

  function formatQty(v) {
    const n = Number(v);
    if (!isFinite(n)) return v;
    return n.toLocaleString('zh-CN', { maximumFractionDigits: 3 });
  }

  async function cancelAppointment(no, button) {
    if (!no) return;
    if (!confirm('确认取消申报 ' + no + ' 吗？取消后不可恢复，需要重新提交申报。')) return;
    button.disabled = true;
    button.textContent = '取消中…';
    try {
      await api('/appointments/' + encodeURIComponent(no) + '/cancel', { method: 'POST', body: {} });
      toast('申报 ' + no + ' 已取消。');
      await loadAppointments();
    } catch (e) {
      button.disabled = false;
      button.textContent = '取消申报';
      if (e.status === 401) {
        clearSession();
        showLogin();
        toast('登录已过期，请重新登录。', 'error');
      } else {
        toast(e.message, 'error');
      }
    }
  }

  // ------------------------------------------------------------------ Booking form
  function updateDirectionCopy() {
    const direction = selectedDirection();
    els.partnerLabel.textContent = direction === '入库' ? '供应商' : '领用单位 / 客户';
    els.partnerName.placeholder = direction === '入库' ? '请输入供应商名称' : '请输入领用单位名称';
  }

  function selectedDirection() {
    const checked = els.bookingForm.querySelector('input[name="direction"]:checked');
    return checked ? checked.value : '入库';
  }

  function syncUnit() {
    const opt = els.goodsName.options[els.goodsName.selectedIndex];
    els.unit.value = opt ? (opt.dataset.unit || '') : '';
  }

  function setDefaultExpectedTime() {
    const now = new Date();
    function pad(n) { return String(n).padStart(2, '0'); }
    els.expectedAt.min = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()) + 'T' + pad(now.getHours()) + ':' + pad(now.getMinutes());
    updateDirectionCopy();
  }

  function handleFiles() {
    const files = Array.from(els.attachments.files || []);
    files.forEach(f => {
      const exists = state.attachments.some(x => x.name === f.name && x.size === f.size && x.lastModified === f.lastModified);
      if (!exists) state.attachments.push(f);
    });
    els.attachments.value = '';
    renderAttachments();
  }

  function renderAttachments() {
    els.attachmentPreview.innerHTML = state.attachments.map((f, i) =>
      '<div class="file-item"><span>📄</span><span class="file-name" title="' + esc(f.name) + '">' + esc(f.name) + '</span>' +
      '<span class="file-size">' + formatFileSize(f.size) + '</span>' +
      '<button type="button" class="link-danger" data-remove-file="' + i + '" title="移除附件">×</button></div>'
    ).join('');
  }

  function removeAttachment(evt) {
    const btn = evt.target.closest('[data-remove-file]');
    if (!btn) return;
    state.attachments.splice(Number(btn.dataset.removeFile), 1);
    renderAttachments();
  }

  function formatFileSize(size) {
    if (!size) return '0 B';
    if (size < 1024) return size + ' B';
    if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KB';
    return (size / 1024 / 1024).toFixed(1) + ' MB';
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const comma = result.indexOf(',');
        if (comma < 0) { reject(new Error('读取附件失败：' + file.name)); return; }
        resolve(result.slice(comma + 1));
      };
      reader.onerror = () => reject(new Error('读取附件失败：' + file.name));
      reader.readAsDataURL(file);
    });
  }

  async function handleBooking(evt) {
    evt.preventDefault();
    hideError(els.bookingError);
    const direction = selectedDirection();
    const goodsName = els.goodsName.value;
    const quantity = parseFloat(els.quantity.value);
    const expectedRaw = els.expectedAt.value;
    const partnerName = els.partnerName.value.trim();

    if (!goodsName) return bookingError('请选择危险品名称');
    if (!els.unit.value) return bookingError('请选择危险品，系统会自动带出计量单位');
    if (!isFinite(quantity) || quantity <= 0) return bookingError('申报数量必须是大于 0 的数字');
    if (!expectedRaw) return bookingError('请选择预计到厂时间');
    const expectedDate = new Date(expectedRaw);
    if (isNaN(expectedDate.getTime())) return bookingError('预计到厂时间格式不正确');
    if (expectedDate.getTime() < Date.now() - 60000) return bookingError('预计到厂时间不能早于当前时间');
    if (!partnerName) return bookingError(direction === '入库' ? '请输入供应商名称' : '请输入领用单位名称');
    if (!state.attachments.length) return bookingError('请至少选择一份申报资料附件');
    const maxSingle = 5 * 1024 * 1024;
    const maxTotal = 8 * 1024 * 1024;
    if (state.attachments.some(f => f.size > maxSingle)) return bookingError('单个附件不能超过 5 MB，请压缩或更换附件');
    if (state.attachments.reduce((sum, f) => sum + f.size, 0) > maxTotal) return bookingError('附件总大小不能超过 8 MB，请减少附件数量或压缩附件');

    const payload = {
      direction: direction,
      goodsName: goodsName,
      partnerName: partnerName,
      quantity: quantity,
      unit: els.unit.value,
      expectedAt: expectedRaw.replace('T', ' '),
      vehiclePlate: els.vehiclePlate.value.trim(),
      driverName: els.driverName.value.trim(),
      driverPhone: els.driverPhone.value.trim(),
      permitNo: els.permitNo.value.trim(),
      remark: els.remark.value.trim()
    };

    setBusy(els.bookingSubmit, true, '正在读取附件…');
    try {
      payload.attachments = await Promise.all(state.attachments.map(async f => ({
        fileName: f.name,
        filePath: 'web-upload/' + f.name,
        contentType: f.type || 'application/octet-stream',
        fileSize: f.size,
        contentBase64: await fileToBase64(f)
      })));
      setBusy(els.bookingSubmit, true, '正在上传附件并提交…');
      const data = await api('/appointments', { method: 'POST', body: payload });
      els.bookingForm.reset();
      state.attachments = [];
      renderAttachments();
      els.unit.value = '';
      setDefaultExpectedTime();
      state.filter = '全部';
      state.trackedNo = data.appointmentNo;
      await loadAppointments();
      const created = state.appointments.find(a => a.appointmentNo === data.appointmentNo);
      if (created) renderStatusBanner(created);
      toast('申报提交成功，编号：' + data.appointmentNo + '。请等待管理员审核。');
    } catch (e) {
      if (e.status === 401) {
        clearSession();
        showLogin();
        toast('登录已过期，请重新登录。', 'error');
      } else {
        bookingError(e.message);
      }
    } finally {
      setBusy(els.bookingSubmit, false, '<span>提交申报</span><b>→</b>');
    }
  }

  function bookingError(message) {
    els.bookingError.textContent = message;
    els.bookingError.hidden = false;
    return false;
  }

  function hideFormErrors() {
    hideError(els.loginError);
    hideError(els.registerError);
    hideError(els.bookingError);
  }

  function hideError(el) {
    el.hidden = true;
    el.textContent = '';
  }

  function setBusy(button, busy, html) {
    button.disabled = busy;
    button.innerHTML = html;
  }

  // ------------------------------------------------------------------ Utilities
  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function toast(message, type) {
    clearTimeout(state.toastTimer);
    els.toast.textContent = message;
    els.toast.className = 'toast show' + (type === 'error' ? ' error' : '');
    state.toastTimer = setTimeout(() => { els.toast.className = 'toast'; }, 3800);
  }
})();

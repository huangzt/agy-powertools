// Self-contained fork UI extension injected non-invasively by lib/fork/host-bridge.mjs.
// Adds:
//   1. "Copy Project Path" in sidebar project (⋮) menus
//   2. Per-account refresh buttons on inactive accounts + "Refresh all" + scheduled auto-refresh
//   3. Unified 5H + Weekly quota display with reset countdown timers in table & sidebar popover
// Zero edits required in upstream lib/native-ui.js, lib/native-panels.js, or lib/locales/*.

(() => {
  const FORK_EXT_VERSION = '1.4.0';
  if (globalThis.__agyForkExtension?.version === FORK_EXT_VERSION && globalThis.__agyForkExtension.armed) {
    return;
  }
  try { globalThis.__agyForkExtension?.dispose?.(); } catch {}

  const FORK_I18N = {
    'zh-CN': {
      copyProjectPath: '复制项目路径',
      autoRefresh: '自动刷新',
      autoRefreshTip: '按设定间隔在后台静默刷新所有已启用备用账号的实时额度',
      autoRefreshInterval: '自动刷新间隔',
      refreshAll: '刷新全部',
      refreshAllQuotas: '刷新所有账号额度',
      refreshLiveQuota: '刷新该账号实时额度',
      reloginRequired: '需先重新登录该账号',
      dismissError: '关闭提示',
      tabGoogleLogin: 'Google 登录',
      tabImportToken: '导入 Refresh Token',
      importTokenHint: '将已有的 Refresh Token 导入到备用账号列表，无需打开浏览器，也不会重启 Antigravity 或中断当前对话。',
      importTokenLabel: 'Refresh Token',
      importTokenPlaceholder: '粘贴 1//...（也支持直接粘贴 JSON 或 go-keyring-base64:...）',
      importAliasLabel: '新账号备注（可选）',
      importAliasPlaceholder: '例如：公司备用号',
      importSubmit: '导入账号',
      importSubmitting: '正在验证并导入…',
      importCancel: '取消',
      importEmptyError: '请先粘贴 Refresh Token',
      minuteUnit: m => `${m}分钟`
    },
    'zh-TW': {
      copyProjectPath: '複製專案路徑',
      autoRefresh: '自動重新整理',
      autoRefreshTip: '依設定間隔在背景靜默重新整理所有已啟用備用帳號的即時額度',
      autoRefreshInterval: '自動重新整理間隔',
      refreshAll: '全部重新整理',
      refreshAllQuotas: '重新整理所有帳號額度',
      refreshLiveQuota: '重新整理此帳號即時額度',
      reloginRequired: '需先重新登入該帳號',
      dismissError: '關閉提示',
      tabGoogleLogin: 'Google 登入',
      tabImportToken: '匯入 Refresh Token',
      importTokenHint: '將現有的 Refresh Token 匯入備用帳號列表，無需開啟瀏覽器，也不會重新啟動 Antigravity 或中斷目前對話。',
      importTokenLabel: 'Refresh Token',
      importTokenPlaceholder: '貼上 1//...（亦支援直接貼上 JSON 或 go-keyring-base64:...）',
      importAliasLabel: '新帳號備註（選填）',
      importAliasPlaceholder: '例如：公司備用號',
      importSubmit: '匯入帳號',
      importSubmitting: '正在驗證並匯入…',
      importCancel: '取消',
      importEmptyError: '請先貼上 Refresh Token',
      minuteUnit: m => `${m}分鐘`
    },
    en: {
      copyProjectPath: 'Copy Project Path',
      autoRefresh: 'Auto refresh',
      autoRefreshTip: 'Silently refresh live quota for enabled backup accounts on a schedule',
      autoRefreshInterval: 'Auto-refresh interval',
      refreshAll: 'Refresh all',
      refreshAllQuotas: 'Refresh all accounts quota',
      refreshLiveQuota: 'Refresh live quota',
      reloginRequired: 'Re-login required',
      dismissError: 'Dismiss',
      tabGoogleLogin: 'Google Sign-In',
      tabImportToken: 'Import Refresh Token',
      importTokenHint: 'Add an existing Refresh Token to your backup accounts without opening a browser or restarting Antigravity.',
      importTokenLabel: 'Refresh Token',
      importTokenPlaceholder: 'Paste 1//... (also accepts JSON or go-keyring-base64:...)',
      importAliasLabel: 'Alias for new account (optional)',
      importAliasPlaceholder: 'e.g. Work backup',
      importSubmit: 'Import account',
      importSubmitting: 'Verifying & importing…',
      importCancel: 'Cancel',
      importEmptyError: 'Please paste a Refresh Token first',
      minuteUnit: m => `${m}m`
    },
    fr: {
      copyProjectPath: 'Copier le chemin du projet',
      autoRefresh: 'Actualisation auto',
      autoRefreshTip: 'Actualiser silencieusement le quota en direct des comptes secondaires actifs selon un intervalle',
      autoRefreshInterval: 'Intervalle d’actualisation auto',
      refreshAll: 'Tout actualiser',
      refreshAllQuotas: 'Actualiser le quota de tous les comptes',
      refreshLiveQuota: 'Actualiser le quota en direct',
      reloginRequired: 'Reconnexion requise',
      dismissError: 'Fermer',
      tabGoogleLogin: 'Connexion Google',
      tabImportToken: 'Importer Refresh Token',
      importTokenHint: 'Importez un Refresh Token dans les comptes secondaires sans ouvrir le navigateur ni redémarrer Antigravity.',
      importTokenLabel: 'Refresh Token',
      importTokenPlaceholder: 'Collez 1//... (JSON ou go-keyring-base64:... acceptés)',
      importAliasLabel: 'Libellé du compte (optionnel)',
      importAliasPlaceholder: 'ex. Compte pro',
      importSubmit: 'Importer',
      importSubmitting: 'Vérification et import…',
      importCancel: 'Annuler',
      importEmptyError: 'Veuillez coller un Refresh Token',
      minuteUnit: m => `${m}m`
    },
    ja: {
      copyProjectPath: 'プロジェクトのパスをコピー',
      autoRefresh: '自動更新',
      autoRefreshTip: '有効な予備アカウントのリアルタイムクォータを定期的にバックグラウンド更新します',
      autoRefreshInterval: '自動更新の間隔',
      refreshAll: 'すべて更新',
      refreshAllQuotas: 'すべてのアカウントのクォータを更新',
      refreshLiveQuota: 'リアルタイムクォータを更新',
      reloginRequired: '再ログインが必要',
      dismissError: '閉じる',
      tabGoogleLogin: 'Google ログイン',
      tabImportToken: 'Refresh Token をインポート',
      importTokenHint: 'ブラウザを開かず、Antigravity を再起動せずに既存の Refresh Token を予備アカウントに追加します。',
      importTokenLabel: 'Refresh Token',
      importTokenPlaceholder: '1//... を貼り付け（JSON / go-keyring-base64:... も対応）',
      importAliasLabel: 'アカウントのメモ（任意）',
      importAliasPlaceholder: '例：仕事用サブ',
      importSubmit: 'インポート',
      importSubmitting: '検証してインポート中…',
      importCancel: 'キャンセル',
      importEmptyError: 'Refresh Token を貼り付けてください',
      minuteUnit: m => `${m}分`
    },
    ko: {
      copyProjectPath: '프로젝트 경로 복사',
      autoRefresh: '자동 새로고침',
      autoRefreshTip: '활성화된 보조 계정의 실시간 할당량을 주기적으로 백그라운드에서 새로고침합니다',
      autoRefreshInterval: '자동 새로고침 간격',
      refreshAll: '모두 새로고침',
      refreshAllQuotas: '모든 계정 할당량 새로고침',
      refreshLiveQuota: '실시간 할당량 새로고침',
      reloginRequired: '다시 로그인 필요',
      dismissError: '닫기',
      tabGoogleLogin: 'Google 로그인',
      tabImportToken: 'Refresh Token 가져오기',
      importTokenHint: '브라우저 로그인이나 Antigravity 재시작 없이 기존 Refresh Token을 보조 계정 목록에 추가합니다.',
      importTokenLabel: 'Refresh Token',
      importTokenPlaceholder: '1//... 붙여넣기 (JSON 또는 go-keyring-base64:... 지원)',
      importAliasLabel: '계정 별칭 (선택)',
      importAliasPlaceholder: '예: 회사 보조 계정',
      importSubmit: '계정 가져오기',
      importSubmitting: '확인 및 가져오는 중…',
      importCancel: '취소',
      importEmptyError: 'Refresh Token을 먼저 붙여넣어 주세요',
      minuteUnit: m => `${m}분`
    },
    de: {
      copyProjectPath: 'Projektpfad kopieren',
      autoRefresh: 'Auto-Aktualisierung',
      autoRefreshTip: 'Live-Kontingent aktivierter Ersatzkonten zeitgesteuert im Hintergrund aktualisieren',
      autoRefreshInterval: 'Intervall für Auto-Aktualisierung',
      refreshAll: 'Alle aktualisieren',
      refreshAllQuotas: 'Kontingent aller Konten aktualisieren',
      refreshLiveQuota: 'Live-Kontingent aktualisieren',
      reloginRequired: 'Erneut anmelden erforderlich',
      dismissError: 'Schließen',
      tabGoogleLogin: 'Google-Anmeldung',
      tabImportToken: 'Refresh Token importieren',
      importTokenHint: 'Fügt ein vorhandenes Refresh Token ohne Browser-Anmeldung oder Neustart von Antigravity hinzu.',
      importTokenLabel: 'Refresh Token',
      importTokenPlaceholder: '1//... einfügen (auch JSON oder go-keyring-base64:...)',
      importAliasLabel: 'Alias für Konto (optional)',
      importAliasPlaceholder: 'z. B. Arbeitskonto',
      importSubmit: 'Importieren',
      importSubmitting: 'Prüfe und importiere…',
      importCancel: 'Abbrechen',
      importEmptyError: 'Bitte zuerst ein Refresh Token einfügen',
      minuteUnit: m => `${m}m`
    },
    es: {
      copyProjectPath: 'Copiar ruta del proyecto',
      autoRefresh: 'Actualización auto',
      autoRefreshTip: 'Actualiza en segundo plano la cuota en vivo de las cuentas secundarias activas según el intervalo',
      autoRefreshInterval: 'Intervalo de actualización auto',
      refreshAll: 'Actualizar todo',
      refreshAllQuotas: 'Actualizar cuota de todas las cuentas',
      refreshLiveQuota: 'Actualizar cuota en vivo',
      reloginRequired: 'Requiere iniciar sesión',
      dismissError: 'Cerrar',
      tabGoogleLogin: 'Inicio con Google',
      tabImportToken: 'Importar Refresh Token',
      importTokenHint: 'Agrega un Refresh Token existente a tus cuentas secundarias sin abrir el navegador ni reiniciar Antigravity.',
      importTokenLabel: 'Refresh Token',
      importTokenPlaceholder: 'Pega 1//... (también acepta JSON o go-keyring-base64:...)',
      importAliasLabel: 'Alias de la cuenta (opcional)',
      importAliasPlaceholder: 'ej. Cuenta de trabajo',
      importSubmit: 'Importar cuenta',
      importSubmitting: 'Verificando e importando…',
      importCancel: 'Cancelar',
      importEmptyError: 'Primero pega un Refresh Token',
      minuteUnit: m => `${m}m`
    },
    ru: {
      copyProjectPath: 'Копировать путь к проекту',
      autoRefresh: 'Автообновление',
      autoRefreshTip: 'Фоново обновлять актуальную квоту включенных резервных аккаунтов по расписанию',
      autoRefreshInterval: 'Интервал автообновления',
      refreshAll: 'Обновить все',
      refreshAllQuotas: 'Обновить квоту всех аккаунтов',
      refreshLiveQuota: 'Обновить актуальную квоту',
      reloginRequired: 'Требуется повторный вход',
      dismissError: 'Закрыть',
      tabGoogleLogin: 'Вход через Google',
      tabImportToken: 'Импорт Refresh Token',
      importTokenHint: 'Добавляет существующий Refresh Token в список резервных аккаунтов без браузера и перезапуска Antigravity.',
      importTokenLabel: 'Refresh Token',
      importTokenPlaceholder: 'Вставьте 1//... (поддерживается JSON или go-keyring-base64:...)',
      importAliasLabel: 'Примечание (необязательно)',
      importAliasPlaceholder: 'Например: рабочий резерв',
      importSubmit: 'Импортировать',
      importSubmitting: 'Проверка и импорт…',
      importCancel: 'Отмена',
      importEmptyError: 'Сначала вставьте Refresh Token',
      minuteUnit: m => `${m}м`
    },
    vi: {
      copyProjectPath: 'Sao chép đường dẫn dự án',
      autoRefresh: 'Tự động làm mới',
      autoRefreshTip: 'Tự động làm mới hạn mức trực tiếp của các tài khoản dự phòng đang bật theo lịch',
      autoRefreshInterval: 'Chu kỳ tự động làm mới',
      refreshAll: 'Làm mới tất cả',
      refreshAllQuotas: 'Làm mới hạn mức tất cả tài khoản',
      refreshLiveQuota: 'Làm mới hạn mức trực tiếp',
      reloginRequired: 'Cần đăng nhập lại',
      dismissError: 'Đóng',
      tabGoogleLogin: 'Đăng nhập Google',
      tabImportToken: 'Nhập Refresh Token',
      importTokenHint: 'Nhập Refresh Token sẵn có vào danh sách dự phòng mà không cần trình duyệt hay khởi động lại Antigravity.',
      importTokenLabel: 'Refresh Token',
      importTokenPlaceholder: 'Dán 1//... (hỗ trợ JSON hoặc go-keyring-base64:...)',
      importAliasLabel: 'Ghi chú tài khoản (tùy chọn)',
      importAliasPlaceholder: 'VD: Tài khoản dự phòng',
      importSubmit: 'Nhập tài khoản',
      importSubmitting: 'Đang xác minh và nhập…',
      importCancel: 'Hủy',
      importEmptyError: 'Vui lòng dán Refresh Token trước',
      minuteUnit: m => `${m}p`
    },
    'pt-BR': {
      copyProjectPath: 'Copiar caminho do projeto',
      autoRefresh: 'Atualização auto',
      autoRefreshTip: 'Atualiza em segundo plano a cota em tempo real das contas reserva ativas conforme o intervalo',
      autoRefreshInterval: 'Intervalo de atualização auto',
      refreshAll: 'Atualizar tudo',
      refreshAllQuotas: 'Atualizar cota de todas as contas',
      refreshLiveQuota: 'Atualizar cota em tempo real',
      reloginRequired: 'Login necessário',
      dismissError: 'Fechar',
      tabGoogleLogin: 'Login com Google',
      tabImportToken: 'Importar Refresh Token',
      importTokenHint: 'Adiciona um Refresh Token existente às contas reserva sem abrir o navegador nem reiniciar o Antigravity.',
      importTokenLabel: 'Refresh Token',
      importTokenPlaceholder: 'Cole 1//... (também aceita JSON ou go-keyring-base64:...)',
      importAliasLabel: 'Apelido da conta (opcional)',
      importAliasPlaceholder: 'ex.: Conta reserva',
      importSubmit: 'Importar conta',
      importSubmitting: 'Verificando e importando…',
      importCancel: 'Cancelar',
      importEmptyError: 'Cole um Refresh Token primeiro',
      minuteUnit: m => `${m}m`
    },
    tr: {
      copyProjectPath: 'Proje Yolunu Kopyala',
      autoRefresh: 'Otomatik yenile',
      autoRefreshTip: 'Etkin yedek hesapların canlı kotasını zamanlanmış olarak arka planda sessizce yeniler',
      autoRefreshInterval: 'Otomatik yenileme aralığı',
      refreshAll: 'Tümünü yenile',
      refreshAllQuotas: 'Tüm hesapların kotasını yenile',
      refreshLiveQuota: 'Canlı kotayı yenile',
      reloginRequired: 'Yeniden giriş gerekli',
      dismissError: 'Kapat',
      tabGoogleLogin: 'Google ile Giriş',
      tabImportToken: 'Refresh Token İçe Aktar',
      importTokenHint: 'Tarayıcı açmadan ve Antigravity’yi yeniden başlatmadan mevcut bir Refresh Token’ı yedek hesaplara ekler.',
      importTokenLabel: 'Refresh Token',
      importTokenPlaceholder: '1//... yapıştırın (JSON veya go-keyring-base64:... desteklenir)',
      importAliasLabel: 'Hesap notu (isteğe bağlı)',
      importAliasPlaceholder: 'Örn: Yedek hesap',
      importSubmit: 'Hesabı içe aktar',
      importSubmitting: 'Doğrulanıyor ve içe aktarılıyor…',
      importCancel: 'İptal',
      importEmptyError: 'Lütfen önce bir Refresh Token yapıştırın',
      minuteUnit: m => `${m}dk`
    }
  };

  const INTERVAL_OPTIONS = [5, 10, 15, 30, 60];
  let activeRuntime = null;

  function bootWithEnv(env) {
    if (!env || typeof document === 'undefined' || !document.body) return null;
    try { activeRuntime?.dispose?.(); } catch {}

    let disposed = false;
    let seq = 0;
    const pending = new Map();
    const signalController = new AbortController();
    const { signal } = signalController;

    let forkSettings = { accountAutoRefresh: true, accountAutoRefreshMinutes: 30 };
    let busyKey = ''; // '', 'all', or accountId
    let lastRefreshError = '';
    let addModalMode = 'google'; // 'google' | 'token'
    let importBusy = false;
    let importError = '';
    let startupTimer = null;
    let periodicTimer = null;
    let countdownTimer = null;
    let silentInFlight = false;
    let mountTimer = null;

    const getRawLang = () => String(env.options?.()?.language || 'zh-CN');
    const getLang = () => {
      const lang = getRawLang();
      return Object.hasOwn(FORK_I18N, lang) ? lang : 'en';
    };
    const L = key => (FORK_I18N[getLang()] || FORK_I18N.en)[key];
    const fmtMin = m => (FORK_I18N[getLang()] || FORK_I18N.en).minuteUnit(m);
    const detectClientVersion = () => {
      try {
        const ua = typeof navigator === 'object' ? String(navigator.userAgent || '') : '';
        return ua.match(/Antigravity\/([0-9.]+)/)?.[1] || '';
      } catch {
        return '';
      }
    };
    const isRemoteWindow = () => Boolean(env.isRemoteSsh?.() || env.accounts?.()?.isRemoteSsh);
    const isEnabled = () => env.options?.()?.enabled !== false;
    const isMultiAccount = () => Boolean(env.options?.()?.multiAccount);

    globalThis.__agyForkReceive = (id, reply) => {
      const entry = pending.get(id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pending.delete(id);
      if (reply?.error && reply.ok !== false) {
        entry.reject(new Error(reply.error));
      } else {
        entry.resolve(reply);
      }
    };

    const forkRequest = (method, payload = {}, timeoutMs = 45000) => new Promise((resolve, reject) => {
      if (disposed || typeof globalThis.__agyForkHost !== 'function') {
        reject(new Error('Fork host bridge unavailable'));
        return;
      }
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('请求超时'));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      globalThis.__agyForkHost(JSON.stringify({ ...payload, id, method }));
    });

    const ensureStyle = () => {
      if (!document.head || document.getElementById('agy-fork-ui-style')) return;
      const style = document.createElement('style');
      style.id = 'agy-fork-ui-style';
      style.setAttribute('data-agy-powertools-root', 'fork-ui-style');
      style.textContent = [
        '@keyframes agy-fork-spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}',
        '.agy-fork-spin{animation:agy-fork-spin 0.9s linear infinite!important}',
        '.agy-fork-interval-select{height:22px;padding:0 4px;border:1px solid var(--border);border-radius:5px;background:var(--secondary);color:var(--foreground);font:inherit;font-size:11px;cursor:pointer;outline:none}',
        '.agy-fork-interval-select:focus-visible{outline:2px solid var(--primary);outline-offset:-1px}',
        '.agy-fork-switch{position:relative;display:inline-flex;align-items:center;width:30px;height:17px;padding:0;border:1px solid var(--border);border-radius:9999px;background:var(--secondary);cursor:pointer;transition:background-color 140ms ease,border-color 140ms ease;flex-shrink:0}',
        '.agy-fork-switch[aria-checked="true"]{background:var(--primary);border-color:var(--primary)}',
        '.agy-fork-switch-thumb{display:block;width:13px;height:13px;border-radius:9999px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transform:translateX(1px);transition:transform 140ms ease;pointer-events:none}',
        '.agy-fork-switch[aria-checked="true"] .agy-fork-switch-thumb{transform:translateX(14px)}',
        '.agy-fork-switch:focus-visible{outline:2px solid var(--primary);outline-offset:1px}',
        '[data-testid="agy-account-window-tabs"],[data-testid="agy-popover-window-tabs"],[data-agy-fork-replaced="true"],[data-agy-fork-add-hidden="true"]{display:none!important}',
        '.agy-fork-qpair{display:inline-flex;align-items:center;gap:8px;font-variant-numeric:tabular-nums;min-width:0}',
        '.agy-fork-qseg{display:inline-flex;align-items:center;gap:3px;white-space:nowrap}',
        '.agy-fork-qtag{font-size:10px;line-height:14px;padding:0 4px;border-radius:4px;background:color-mix(in srgb,var(--foreground) 7%,transparent);color:var(--muted-foreground);font-weight:500;flex-shrink:0}',
        '.agy-fork-qreset{font-size:10px;line-height:14px;color:color-mix(in srgb,var(--muted-foreground) 86%,transparent);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}',
        '.agy-fork-qval{font-size:11px;font-weight:600;color:var(--foreground);flex-shrink:0}',
        '.agy-fork-qval[data-tone="warning"]{color:var(--warning)}',
        '.agy-fork-qval[data-tone="critical"]{color:var(--error)}',
        '.pt-acct-quota-chips[data-agy-fork-unified="table"] .pt-acct-chip-label{min-width:0;overflow:hidden;text-overflow:ellipsis}',
        '.agy-fork-mini-card{display:flex;flex-direction:column;gap:4px;min-width:0}',
        '.agy-fork-mini-title{font-size:11px;font-weight:500;color:var(--muted-foreground);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
        '.agy-fork-mini-row{display:flex;flex-direction:column;gap:2px;min-width:0}',
        '.agy-fork-mini-line{display:flex;align-items:center;justify-content:space-between;gap:4px;font-size:11px;line-height:14px;min-width:0}',
        '.agy-fork-mini-right{display:inline-flex;align-items:center;justify-content:flex-end;gap:4px;min-width:0;flex:1}',
        '.agy-fork-mini-right .agy-fork-qval{min-width:2.6em;text-align:right}',
        '.agy-fork-pop-refresh{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);cursor:pointer;flex-shrink:0;transition:background-color 120ms ease,color 120ms ease}',
        '.agy-fork-pop-refresh:hover:not(:disabled){background:var(--secondary);color:var(--foreground)}',
        '.agy-fork-pop-refresh:focus-visible{outline:2px solid var(--primary);outline-offset:-1px}',
        '.agy-fork-pop-refresh:disabled{opacity:.55;cursor:default}',
        '.agy-fork-error-bar{display:flex;align-items:flex-start;justify-content:space-between;gap:6px;margin:4px 6px;padding:6px 8px;border-radius:6px;background:color-mix(in srgb,var(--error) 12%,transparent);color:var(--error);font-size:11px;line-height:1.4;word-break:break-word}',
        '.agy-fork-error-bar[data-scope="overview"]{margin:6px 0 0}',
        '.agy-fork-error-close{border:0;background:transparent;color:inherit;opacity:.75;cursor:pointer;padding:0 2px;line-height:1;font-size:13px;flex-shrink:0}',
        '.agy-fork-error-close:hover{opacity:1}',
        '.agy-fork-add-tabs{display:inline-flex;align-items:center;gap:2px;padding:3px;border-radius:8px;background:color-mix(in srgb,var(--secondary) 78%,transparent);border:1px solid var(--border);align-self:flex-start}',
        '.agy-fork-add-tab{border:0;border-radius:6px;padding:4px 10px;background:transparent;color:var(--muted-foreground);font:inherit;font-size:12px;font-weight:500;cursor:pointer;transition:background-color 120ms ease,color 120ms ease}',
        '.agy-fork-add-tab[aria-selected="true"]{background:var(--background,var(--card));color:var(--foreground);box-shadow:0 1px 2px rgba(0,0,0,.18)}',
        '.agy-fork-add-tab:disabled{opacity:.55;cursor:default}',
        '.agy-fork-import-panel{display:flex;flex-direction:column;gap:12px}',
        '.agy-fork-import-textarea{width:100%;min-height:76px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--background,transparent);color:var(--foreground);font-family:var(--font-mono,ui-monospace,monospace);font-size:12px;line-height:1.45;resize:vertical;box-sizing:border-box}',
        '.agy-fork-import-textarea:focus{outline:none;border-color:var(--primary);box-shadow:0 0 0 2px color-mix(in srgb,var(--primary) 20%,transparent)}',
        '.agy-fork-import-actions{display:flex;justify-content:flex-end;gap:8px;padding-top:2px}',
        '.agy-fork-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 14px;border-radius:8px;font:inherit;font-size:13px;font-weight:500;cursor:pointer;border:1px solid var(--border);background:var(--secondary);color:var(--foreground);transition:opacity 120ms ease,filter 120ms ease}',
        '.agy-fork-btn.primary{border-color:transparent;background:var(--primary);color:var(--primary-foreground,#fff)}',
        '.agy-fork-btn:hover:not(:disabled){filter:brightness(1.06)}',
        '.agy-fork-btn:disabled{opacity:.55;cursor:default}'
      ].join('\n');
      document.head.appendChild(style);
    };
    ensureStyle();

    // 1. Mount Project (⋮) Menu "Copy Project Path"
    const projectPathHandle = typeof installProjectPathMenu === 'function'
      ? installProjectPathMenu(document, {
          enabled: () => isEnabled(),
          getProjects: () => env.adapter?.projectService?.()?.projectsStateProvider?.getState?.() || [],
          fiberOf: env.adapter?.fiber,
          platform: typeof env.platform === 'string' ? env.platform : (typeof globalThis.__agyPlatform === 'string' ? globalThis.__agyPlatform : ''),
          isRemoteSsh: () => isRemoteWindow(),
          text: () => L('copyProjectPath'),
          signal
        })
      : null;

    // 1.5 Mount Orchestrator Execution Model menu & combined trigger short label
    const orchestratorMenuHandle = typeof installOrchestratorExecutorMenu === 'function'
      ? installOrchestratorExecutorMenu(document, {
          enabled: () => isEnabled(),
          fiberOf: env.adapter?.fiber,
          getLanguage: () => getLang(),
          signal
        })
      : null;

    // 2. Remote quota refresh & auto-refresh scheduler
    const stopSchedule = () => {
      if (startupTimer) { clearTimeout(startupTimer); startupTimer = null; }
      if (periodicTimer) { clearInterval(periodicTimer); periodicTimer = null; }
    };

    const runSilentAutoRefresh = async ({ onlyIfStale = false } = {}) => {
      if (disposed || silentInFlight || busyKey || isRemoteWindow()) return;
      if (!isEnabled() || !isMultiAccount() || !forkSettings.accountAutoRefresh) return;
      const store = env.accounts?.();
      const list = Array.isArray(store?.accounts) ? store.accounts : [];
      const activeId = store?.activeId || '';
      const inactiveEnabled = list.filter(a => a && a.id !== activeId && !a.disabled && a.hasCredential !== false);
      if (!inactiveEnabled.length) return;
      const intervalMs = forkSettings.accountAutoRefreshMinutes * 60_000;
      if (onlyIfStale) {
        const nowMs = Date.now();
        const hasStale = inactiveEnabled.some(a => !Number.isFinite(a.syncedAtMs) || (nowMs - a.syncedAtMs) >= intervalMs);
        if (!hasStale) return;
      }
      silentInFlight = true;
      try {
        const res = await forkRequest('fork.refreshRemoteQuotas', { accountId: '', clientVersion: detectClientVersion() });
        if (!disposed && res?.refreshed > 0) {
          await env.loadAccounts?.().catch?.(() => {});
        }
      } catch {}
      finally { silentInFlight = false; }
    };

    const syncSchedule = () => {
      stopSchedule();
      if (disposed || isRemoteWindow() || !isEnabled() || !isMultiAccount() || !forkSettings.accountAutoRefresh) return;
      const intervalMs = forkSettings.accountAutoRefreshMinutes * 60_000;
      startupTimer = setTimeout(() => {
        startupTimer = null;
        void runSilentAutoRefresh({ onlyIfStale: true });
      }, 20000);
      periodicTimer = setInterval(() => {
        void runSilentAutoRefresh({ onlyIfStale: false });
      }, intervalMs);
    };

    const updateForkSettings = async patch => {
      try {
        const next = await forkRequest('fork.settingsSet', { settings: patch });
        if (!disposed && next && typeof next === 'object') {
          forkSettings = {
            accountAutoRefresh: Boolean(next.accountAutoRefresh),
            accountAutoRefreshMinutes: INTERVAL_OPTIONS.includes(Number(next.accountAutoRefreshMinutes))
              ? Number(next.accountAutoRefreshMinutes)
              : 30
          };
          syncSchedule();
          syncDom();
        }
      } catch {}
    };

    const maskEmailText = email => {
      const s = String(email || '').trim();
      const at = s.indexOf('@');
      if (at <= 0) return s;
      const head = s.slice(0, Math.min(2, at));
      return `${head}***${s.slice(at)}`;
    };

    const formatRefreshErrorSummary = res => {
      if (!res || typeof res !== 'object') return '';
      if (typeof res.error === 'string' && res.error.trim()) return res.error.trim();
      const errs = Array.isArray(res.errors) ? res.errors.filter(e => e && e.error) : [];
      if (!errs.length) return '';
      return errs.map(e => {
        const label = e.email ? `${maskEmailText(e.email)}: ` : '';
        return `${label}${e.error}`;
      }).join('；');
    };

    const triggerRefresh = async (targetAccountId = '') => {
      if (disposed || busyKey || isRemoteWindow()) return;
      busyKey = targetAccountId || 'all';
      lastRefreshError = '';
      syncDom();
      try {
        if (!targetAccountId) {
          const activeId = env.accounts?.()?.activeId || '';
          const tasks = [
            typeof env.refreshAccountQuotas === 'function'
              ? env.refreshAccountQuotas(activeId).catch(() => null)
              : Promise.resolve(null),
            forkRequest('fork.refreshRemoteQuotas', { accountId: '', clientVersion: detectClientVersion() })
              .catch(err => ({ ok: false, error: err?.message || '刷新备用账号额度失败' }))
          ];
          const [, remoteRes] = await Promise.all(tasks);
          lastRefreshError = formatRefreshErrorSummary(remoteRes);
          if (!disposed) await env.loadAccounts?.().catch?.(() => {});
        } else {
          const remoteRes = await forkRequest('fork.refreshRemoteQuotas', { accountId: targetAccountId, clientVersion: detectClientVersion() })
            .catch(err => ({ ok: false, error: err?.message || '刷新备用账号额度失败' }));
          lastRefreshError = formatRefreshErrorSummary(remoteRes);
          if (!disposed) await env.loadAccounts?.().catch?.(() => {});
        }
      } catch (err) {
        lastRefreshError = err?.message || '刷新额度失败';
      }
      finally {
        busyKey = '';
        if (!disposed) syncDom();
      }
    };

    // Helper: create a crisp inline SVG refresh icon (independent of icon font classes)
    const makeIconSpan = (_name, size = 14) => {
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', String(size));
      svg.setAttribute('height', String(size));
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '2');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      svg.style.cssText = `width:${size}px;height:${size}px;display:inline-block;flex-shrink:0;fill:none;stroke:currentColor;`;
      const p1 = document.createElementNS(ns, 'path');
      p1.setAttribute('d', 'M21 12a9 9 0 1 1-2.64-6.36');
      const p2 = document.createElementNS(ns, 'path');
      p2.setAttribute('d', 'M21 3v6h-6');
      svg.appendChild(p1);
      svg.appendChild(p2);
      return svg;
    };

    // 3. DOM synchronization for Quotas page toolbar & inactive account rows/cards
    const syncToolbar = overview => {
      const toolbar = overview.querySelector('.pt-toolbar');
      if (!toolbar) return;
      const isSsh = Boolean(isRemoteWindow() || overview.querySelector('[data-testid="agy-accounts-ssh-badge"]'));
      const existingAuto = toolbar.querySelector('[data-testid="agy-fork-autorefresh-box"]');
      const existingAll = toolbar.querySelector('[data-testid="agy-fork-refresh-all"]');

      if (isSsh || !isEnabled()) {
        existingAuto?.remove();
        existingAll?.remove();
        return;
      }

      // Auto-refresh box
      let autoBox = existingAuto;
      if (!autoBox) {
        autoBox = document.createElement('div');
        autoBox.className = 'pt-acct-autoswitch';
        autoBox.setAttribute('data-testid', 'agy-fork-autorefresh-box');
        autoBox.setAttribute('data-agy-powertools-root', 'fork-ui');

        const ic = makeIconSpan('refresh', 14);
        ic.setAttribute('data-fork-role', 'icon');

        const label = document.createElement('span');
        label.setAttribute('data-fork-role', 'label');

        const sel = document.createElement('select');
        sel.className = 'agy-fork-interval-select';
        sel.setAttribute('data-testid', 'agy-fork-autorefresh-interval');
        for (const m of INTERVAL_OPTIONS) {
          const opt = document.createElement('option');
          opt.value = String(m);
          sel.appendChild(opt);
        }
        sel.addEventListener('change', e => {
          const v = Number(e.target.value);
          if (INTERVAL_OPTIONS.includes(v)) void updateForkSettings({ accountAutoRefreshMinutes: v });
        });

        const sw = document.createElement('button');
        sw.type = 'button';
        sw.setAttribute('role', 'switch');
        sw.className = 'agy-fork-switch';
        sw.setAttribute('data-testid', 'agy-fork-autorefresh-toggle');
        const thumb = document.createElement('span');
        thumb.className = 'agy-fork-switch-thumb';
        sw.appendChild(thumb);
        sw.addEventListener('click', () => {
          void updateForkSettings({ accountAutoRefresh: !forkSettings.accountAutoRefresh });
        });

        autoBox.append(ic, label, sel, sw);
        const autoSwitchEl = toolbar.querySelector('[data-testid="agy-autoswitch-toggle"]')?.closest('.pt-acct-autoswitch');
        if (autoSwitchEl) toolbar.insertBefore(autoBox, autoSwitchEl);
        else toolbar.prepend(autoBox);
      }

      autoBox.setAttribute('data-pt-tip', L('autoRefreshTip'));
      const ic = autoBox.querySelector('[data-fork-role="icon"]');
      if (ic) ic.style.color = forkSettings.accountAutoRefresh ? 'var(--primary)' : 'var(--muted-foreground)';
      const label = autoBox.querySelector('[data-fork-role="label"]');
      if (label && label.textContent !== L('autoRefresh')) label.textContent = L('autoRefresh');
      const sel = autoBox.querySelector('[data-testid="agy-fork-autorefresh-interval"]');
      if (sel) {
        sel.style.display = forkSettings.accountAutoRefresh ? '' : 'none';
        sel.setAttribute('aria-label', L('autoRefreshInterval'));
        sel.value = String(forkSettings.accountAutoRefreshMinutes);
        [...sel.options].forEach((opt, idx) => {
          const txt = fmtMin(INTERVAL_OPTIONS[idx]);
          if (opt.textContent !== txt) opt.textContent = txt;
        });
      }
      const sw = autoBox.querySelector('[data-testid="agy-fork-autorefresh-toggle"]');
      if (sw) {
        sw.setAttribute('aria-checked', forkSettings.accountAutoRefresh ? 'true' : 'false');
        sw.setAttribute('aria-label', L('autoRefresh'));
      }

      // "Refresh all" button
      const addBtn = toolbar.querySelector('[data-testid="agy-add-account"]');
      const hasAccounts = (env.accounts?.()?.accounts?.length || 0) > 0;
      if (!hasAccounts) {
        existingAll?.remove();
        return;
      }
      let allBtn = existingAll;
      if (!allBtn) {
        allBtn = document.createElement('button');
        allBtn.type = 'button';
        allBtn.className = addBtn ? addBtn.className : '';
        allBtn.setAttribute('data-testid', 'agy-fork-refresh-all');
        allBtn.setAttribute('data-agy-powertools-root', 'fork-ui');
        const btnIcon = makeIconSpan('refresh', 14);
        btnIcon.setAttribute('data-fork-role', 'btn-icon');
        const btnText = document.createElement('span');
        btnText.setAttribute('data-fork-role', 'btn-label');
        allBtn.append(btnIcon, btnText);
        allBtn.addEventListener('click', () => { void triggerRefresh(''); });
        if (addBtn) toolbar.insertBefore(allBtn, addBtn);
        else toolbar.appendChild(allBtn);
      }
      allBtn.disabled = Boolean(busyKey);
      const btnText = allBtn.querySelector('[data-fork-role="btn-label"]');
      if (btnText && btnText.textContent !== L('refreshAll')) btnText.textContent = L('refreshAll');
      const btnIcon = allBtn.querySelector('[data-fork-role="btn-icon"]');
      if (btnIcon) btnIcon.classList.toggle('agy-fork-spin', busyKey === 'all');
    };

    const syncAccountItems = overview => {
      const isSsh = Boolean(isRemoteWindow() || overview.querySelector('[data-testid="agy-accounts-ssh-badge"]'));
      if (isSsh || !isEnabled()) {
        for (const el of overview.querySelectorAll('[data-testid^="agy-fork-refresh-quota-"]')) el.remove();
        return;
      }

      const acctList = env.accounts?.()?.accounts || [];
      const byId = new Map(acctList.map(a => [a.id, a]));
      const items = overview.querySelectorAll('[data-testid^="agy-account-row-"], [data-testid^="agy-account-card-"]');

      for (const item of items) {
        const testId = item.getAttribute('data-testid') || '';
        const accountId = testId.replace(/^agy-account-(?:row|card)-/, '');
        if (!accountId) continue;

        const isActive = item.getAttribute('data-active') === 'true';
        const isDisabled = item.getAttribute('data-disabled') === 'true';
        const forkTestId = `agy-fork-refresh-quota-${accountId}`;
        const existingBtn = item.querySelector(`[data-testid="${forkTestId}"]`);

        if (isActive || isDisabled || item.querySelector(`[data-testid="agy-refresh-quota-${accountId}"]`)) {
          existingBtn?.remove();
          continue;
        }

        const renameBtn = item.querySelector(`[data-testid="agy-rename-account-${accountId}"]`);
        if (!renameBtn || !renameBtn.parentElement) continue;

        const acct = byId.get(accountId);
        const needsRelogin = acct?.hasCredential === false;

        let btn = existingBtn;
        if (!btn) {
          btn = document.createElement('button');
          btn.type = 'button';
          btn.className = renameBtn.className;
          btn.setAttribute('data-testid', forkTestId);
          btn.setAttribute('data-agy-powertools-root', 'fork-ui');
          const ic = makeIconSpan('refresh', 14);
          ic.setAttribute('data-fork-role', 'row-icon');
          btn.appendChild(ic);
          btn.addEventListener('click', e => {
            e.preventDefault();
            e.stopPropagation();
            if (!needsRelogin) void triggerRefresh(accountId);
          });
          renameBtn.parentElement.insertBefore(btn, renameBtn);
        }

        const tip = needsRelogin ? L('reloginRequired') : L('refreshLiveQuota');
        btn.disabled = Boolean(busyKey || needsRelogin);
        btn.setAttribute('title', tip);
        btn.setAttribute('data-pt-tip', tip);
        btn.setAttribute('aria-label', tip);
        const ic = btn.querySelector('[data-fork-role="row-icon"]');
        if (ic) {
          const spinning = busyKey === accountId || (busyKey === 'all' && !needsRelogin);
          ic.classList.toggle('agy-fork-spin', spinning);
        }
      }
    };

    // 4. Unified 5H + Weekly quota display (eliminates separate 5H / Weekly toggle switching)
    const weekLabel = () => {
      const lang = getLang();
      if (lang === 'zh-CN' || lang === 'zh-TW') return '周';
      if (lang === 'ja') return '週';
      if (lang === 'ko') return '주';
      return '7d';
    };

    const readLiveFraction = b => {
      const raw = b?.remaining?.case === 'remainingFraction' ? b.remaining.value : b?.remainingFraction;
      return typeof raw === 'number' && Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : null;
    };

    const readLiveResetMs = (b, frac) => {
      if (frac != null && frac >= 1 && b?.description === '') return null;
      if (Number.isFinite(b?.resetTimeMs)) return b.resetTimeMs;
      if (typeof b?.resetTime === 'string') {
        const ms = Date.parse(b.resetTime);
        return Number.isFinite(ms) ? ms : null;
      }
      if (b?.resetTime?.seconds != null) {
        return Number(b.resetTime.seconds) * 1000 + Math.floor((Number(b.resetTime.nanos) || 0) / 1e6);
      }
      return null;
    };

    const normalizeLiveGroups = rawGroups => (Array.isArray(rawGroups) ? rawGroups : [])
      .filter(g => g && typeof g === 'object')
      .map(g => ({
        displayName: typeof g.displayName === 'string' ? g.displayName : '',
        buckets: (Array.isArray(g.buckets) ? g.buckets : [])
          .filter(b => b && b.disabled !== true)
          .map(b => {
            const remainingFraction = readLiveFraction(b);
            return {
              bucketId: String(b.bucketId || ''),
              window: b.window === 'weekly' || /weekly/i.test(b.bucketId || '') ? 'weekly' : '5h',
              remainingFraction,
              resetTimeMs: readLiveResetMs(b, remainingFraction)
            };
          })
      }));

    const toneForFraction = frac => (frac == null ? 'ok' : frac < 0.1 ? 'critical' : frac < 0.25 ? 'warning' : 'ok');
    const colorForTone = tone => (tone === 'critical' ? 'var(--error)' : tone === 'warning' ? 'var(--warning)' : 'var(--primary)');

    const shortGroupLabel = (group, compact = false) => {
      const name = String(group?.displayName || '');
      if (/argon/i.test(name)) return 'Argon';
      if (/claude|gpt/i.test(name)) return compact ? 'Claude/GPT' : 'Claude / GPT';
      if (/gemini/i.test(name)) return 'Gemini';
      return name || '-';
    };

    const summarizeUnifiedGroups = (acct, isActive) => {
      const nowMs = Date.now();
      const capEmail = String(env.capabilities?.()?.email || '').trim().toLowerCase();
      const acctEmail = String(acct?.email || '').trim().toLowerCase();
      const liveGroups = isActive && (!capEmail || !acctEmail || capEmail === acctEmail)
        ? normalizeLiveGroups(env.account?.()?.groups)
        : [];
      const effectiveAcct = liveGroups.length ? { ...acct, groups: liveGroups } : acct;
      const syncedAtMs = isActive ? (env.accountFetchedAt?.() || acct?.syncedAtMs) : acct?.syncedAtMs;
      const H = globalThis.__agyAccounts;

      if (typeof H?.summarizeAccountQuota === 'function') {
        const summary = H.summarizeAccountQuota(effectiveAcct, nowMs, { isActive, syncedAtMs });
        return (summary?.groups || []).map(g => {
          const b5 = g.buckets.find(b => b.window === '5h') || null;
          const bw = g.buckets.find(b => b.window === 'weekly') || null;
          return { key: g.key, displayName: g.displayName, b5, bw };
        });
      }

      return (effectiveAcct?.groups || []).map((g, idx) => {
        const buckets = Array.isArray(g?.buckets) ? g.buckets : [];
        const mapB = b => b ? ({
          ...b,
          effectiveFraction: b.remainingFraction,
          isReset: false,
          tone: toneForFraction(b.remainingFraction)
        }) : null;
        return {
          key: String(g?.displayName || idx),
          displayName: g?.displayName || '',
          b5: mapB(buckets.find(b => b.window === '5h')),
          bw: mapB(buckets.find(b => b.window === 'weekly'))
        };
      });
    };

    const formatBucketReset = (b, nowMs) => {
      if (!b || b.isReset || !Number.isFinite(b.resetTimeMs)) return '';
      const diffMs = b.resetTimeMs - nowMs;
      if (diffMs <= 0) return '';
      const totalMin = Math.max(1, Math.ceil(diffMs / 60000));
      const days = Math.floor(totalMin / 1440);
      const hours = Math.floor((totalMin % 1440) / 60);
      const mins = totalMin % 60;
      const lang = getRawLang();
      if (lang === 'zh-TW') {
        if (days > 0) return hours > 0 ? `${days}天${hours}小時後` : `${days}天後`;
        if (hours > 0) return mins > 0 ? `${hours}小時${mins}分後` : `${hours}小時後`;
        return `${mins}分後`;
      }
      if (lang.startsWith('zh-')) {
        if (days > 0) return hours > 0 ? `${days}天${hours}小时后` : `${days}天后`;
        if (hours > 0) return mins > 0 ? `${hours}小时${mins}分后` : `${hours}小时后`;
        return `${mins}分后`;
      }
      if (lang === 'tr') {
        if (days > 0) return hours > 0 ? `${days}g ${hours}sa` : `${days}g`;
        if (hours > 0) return mins > 0 ? `${hours}sa ${mins}dk` : `${hours}sa`;
        return `${mins}dk`;
      }
      if (lang === 'th') {
        if (days > 0) return hours > 0 ? `${days} วัน ${hours} ชม.` : `${days} วัน`;
        if (hours > 0) return mins > 0 ? `${hours} ชม. ${mins} น.` : `${hours} ชม.`;
        return `${mins} น.`;
      }
      if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
      if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
      return `${mins}m`;
    };

    const formatBucketTip = (label, b, nowMs) => {
      if (!b) return '';
      const pct = b.effectiveFraction == null ? '-' : `${b.isReset ? '≈' : ''}${Math.round(b.effectiveFraction * 100)}%`;
      const H = globalThis.__agyAccounts;
      const lang = getRawLang();
      let cd = '';
      if (!b.isReset && Number.isFinite(b.resetTimeMs) && b.resetTimeMs > nowMs) {
        if (typeof H?.formatResetCountdown === 'function') {
          cd = H.formatResetCountdown(b.resetTimeMs, nowMs, lang);
        } else {
          cd = formatBucketReset(b, nowMs);
        }
      }
      return cd ? `${label} ${pct} (${cd})` : `${label} ${pct}`;
    };

    const worstTone = (a, b) => {
      const rank = t => (t === 'critical' ? 2 : t === 'warning' ? 1 : 0);
      return rank(a) >= rank(b) ? a : b;
    };

    const syncUnifiedTableQuotas = overview => {
      const table = overview.querySelector('[data-testid="agy-accounts-table"]');
      if (!table || !isEnabled()) return;

      // Widen the quota column so both 5h and weekly values with reset timers sit comfortably on one line.
      const cols = table.querySelectorAll('colgroup col');
      for (const col of cols) {
        if (col.style?.width === '214px') col.style.width = '340px';
        else if (col.style?.width === '186px') col.style.width = '168px';
      }

      const store = env.accounts?.();
      const accounts = Array.isArray(store?.accounts) ? store.accounts : [];
      const byId = new Map(accounts.map(a => [a.id, a]));
      const nowMs = Date.now();
      const wLbl = weekLabel();
      const rawLang = getRawLang();

      const rows = table.querySelectorAll('tbody tr[data-testid^="agy-account-row-"]');
      for (const row of rows) {
        if (row.getAttribute('data-disabled') === 'true') continue;
        const accountId = (row.getAttribute('data-testid') || '').replace(/^agy-account-row-/, '');
        const acct = byId.get(accountId);
        if (!acct) continue;
        const nativeChipsBox = row.querySelector('.pt-acct-quota-chips:not([data-agy-powertools-root="fork-ui"])');
        if (!nativeChipsBox || !nativeChipsBox.parentElement) continue;

        const isActive = row.getAttribute('data-active') === 'true';
        const groups = summarizeUnifiedGroups(acct, isActive);
        if (!groups.length) continue;

        let forkChipsBox = row.querySelector('.pt-acct-quota-chips[data-agy-fork-unified="table"]');
        if (!forkChipsBox) {
          forkChipsBox = document.createElement('div');
          forkChipsBox.className = 'pt-acct-quota-chips';
          forkChipsBox.setAttribute('data-agy-powertools-root', 'fork-ui');
          forkChipsBox.setAttribute('data-agy-fork-unified', 'table');
          nativeChipsBox.parentElement.insertBefore(forkChipsBox, nativeChipsBox.nextSibling || null);
        }
        nativeChipsBox.setAttribute('data-agy-fork-replaced', 'true');

        const prepared = groups.map(g => ({
          ...g,
          cd5: formatBucketReset(g.b5, nowMs),
          cdW: formatBucketReset(g.bw, nowMs)
        }));

        const sig = `${rawLang}|` + prepared.map(g => `${g.key}:${g.b5?.effectiveFraction ?? 'n'}:${g.b5?.isReset ? 1 : 0}:${g.cd5}:${g.bw?.effectiveFraction ?? 'n'}:${g.bw?.isReset ? 1 : 0}:${g.cdW}`).join(';');
        if (forkChipsBox.getAttribute('data-agy-fork-unified-sig') === sig) {
          continue;
        }

        forkChipsBox.setAttribute('data-agy-fork-unified-sig', sig);
        forkChipsBox.innerHTML = '';

        for (const g of prepared) {
          const pct5 = g.b5?.effectiveFraction == null ? null : Math.round(g.b5.effectiveFraction * 100);
          const pctW = g.bw?.effectiveFraction == null ? null : Math.round(g.bw.effectiveFraction * 100);
          const tone5 = g.b5?.tone || toneForFraction(g.b5?.effectiveFraction);
          const toneW = g.bw?.tone || toneForFraction(g.bw?.effectiveFraction);
          const overallTone = worstTone(tone5, toneW);
          const minPct = pct5 != null && pctW != null ? Math.min(pct5, pctW) : (pct5 ?? pctW ?? 0);

          const tipParts = [formatBucketTip('5h', g.b5, nowMs), formatBucketTip(wLbl, g.bw, nowMs)].filter(Boolean);
          const chip = document.createElement('div');
          chip.className = 'pt-acct-quota-chip';
          chip.setAttribute('data-tone', overallTone);
          if (tipParts.length) chip.setAttribute('data-pt-tip', tipParts.join(' / '));

          const fill = document.createElement('span');
          fill.className = 'pt-acct-chip-fill';
          fill.style.width = `${minPct}%`;

          const lbl = document.createElement('span');
          lbl.className = 'pt-acct-chip-label';
          lbl.textContent = shortGroupLabel(g, false);

          const meta = document.createElement('span');
          meta.className = 'pt-acct-chip-meta agy-fork-qpair';

          const appendSeg = (tagText, bucket, pct, tone, resetText) => {
            if (!bucket && pct == null) return;
            const seg = document.createElement('span');
            seg.className = 'agy-fork-qseg';
            const tag = document.createElement('span');
            tag.className = 'agy-fork-qtag';
            tag.textContent = tagText;
            seg.appendChild(tag);
            if (resetText) {
              const resetEl = document.createElement('span');
              resetEl.className = 'agy-fork-qreset tabular-nums';
              resetEl.setAttribute('data-agy-fork-reset', 'true');
              resetEl.textContent = resetText;
              seg.appendChild(resetEl);
            }
            const val = document.createElement('strong');
            val.className = 'agy-fork-qval tabular-nums';
            val.setAttribute('data-tone', tone);
            val.textContent = pct == null ? '-' : `${bucket?.isReset ? '≈' : ''}${pct}%`;
            seg.appendChild(val);
            meta.appendChild(seg);
          };

          appendSeg('5h', g.b5, pct5, tone5, g.cd5);
          appendSeg(wLbl, g.bw, pctW, toneW, g.cdW);

          chip.append(fill, lbl, meta);
          forkChipsBox.appendChild(chip);
        }
      }
    };

    const syncUnifiedPopoverQuotas = popover => {
      if (!popover || !isEnabled()) return;
      const store = env.accounts?.();
      const accounts = Array.isArray(store?.accounts) ? store.accounts : [];
      const cap = env.capabilities?.() || {};
      const byId = new Map(accounts.map(a => [a.id, a]));
      if (cap.email && !byId.has('live-current')) {
        byId.set('live-current', { id: 'live-current', email: cap.email, groups: normalizeLiveGroups(env.account?.()?.groups) });
      }
      const nowMs = Date.now();
      const wLbl = weekLabel();
      const rawLang = getRawLang();

      const items = popover.querySelectorAll('[data-testid^="agy-account-row-"]');
      for (const item of items) {
        if (item.getAttribute('data-disabled') === 'true') continue;
        const accountId = (item.getAttribute('data-testid') || '').replace(/^agy-account-row-/, '');
        const acct = byId.get(accountId);
        if (!acct) continue;
        const nativeGrid = item.querySelector('.pt-acct-mini-grid:not([data-agy-powertools-root="fork-ui"])');
        if (!nativeGrid || !nativeGrid.parentElement) continue;

        const isActive = item.getAttribute('data-active') === 'true';
        const groups = summarizeUnifiedGroups(acct, isActive);
        if (!groups.length) continue;

        let forkGrid = item.querySelector('.pt-acct-mini-grid[data-agy-fork-unified="popover"]');
        if (!forkGrid) {
          forkGrid = document.createElement('div');
          forkGrid.className = 'pt-acct-mini-grid';
          forkGrid.setAttribute('data-agy-powertools-root', 'fork-ui');
          forkGrid.setAttribute('data-agy-fork-unified', 'popover');
          nativeGrid.parentElement.insertBefore(forkGrid, nativeGrid.nextSibling || null);
        }
        nativeGrid.setAttribute('data-agy-fork-replaced', 'true');

        const prepared = groups.map(g => ({
          ...g,
          cd5: formatBucketReset(g.b5, nowMs),
          cdW: formatBucketReset(g.bw, nowMs)
        }));

        const sig = `${rawLang}|` + prepared.map(g => `${g.key}:${g.b5?.effectiveFraction ?? 'n'}:${g.b5?.isReset ? 1 : 0}:${g.cd5}:${g.bw?.effectiveFraction ?? 'n'}:${g.bw?.isReset ? 1 : 0}:${g.cdW}`).join(';');
        if (forkGrid.getAttribute('data-agy-fork-unified-sig') === sig) {
          continue;
        }

        forkGrid.setAttribute('data-agy-fork-unified-sig', sig);
        forkGrid.innerHTML = '';

        for (const g of prepared) {
          const card = document.createElement('div');
          card.className = 'agy-fork-mini-card';

          const title = document.createElement('div');
          title.className = 'agy-fork-mini-title';
          title.textContent = shortGroupLabel(g, true);
          card.appendChild(title);

          const addBarRow = (tagText, bucket, resetText) => {
            if (!bucket) return;
            const pct = bucket.effectiveFraction == null ? null : Math.round(bucket.effectiveFraction * 100);
            const tone = bucket.tone || toneForFraction(bucket.effectiveFraction);
            const rowEl = document.createElement('div');
            rowEl.className = 'agy-fork-mini-row';
            const tip = formatBucketTip(tagText, bucket, nowMs);
            if (tip) rowEl.setAttribute('data-pt-tip', tip);

            const line = document.createElement('div');
            line.className = 'agy-fork-mini-line';
            const tag = document.createElement('span');
            tag.className = 'agy-fork-qtag';
            tag.textContent = tagText;
            const right = document.createElement('span');
            right.className = 'agy-fork-mini-right';
            if (resetText) {
              const resetEl = document.createElement('span');
              resetEl.className = 'agy-fork-qreset tabular-nums';
              resetEl.setAttribute('data-agy-fork-reset', 'true');
              resetEl.textContent = resetText;
              right.appendChild(resetEl);
            }
            const val = document.createElement('span');
            val.className = 'agy-fork-qval tabular-nums';
            val.setAttribute('data-tone', tone);
            val.textContent = pct == null ? '-' : `${bucket.isReset ? '≈' : ''}${pct}%`;
            right.appendChild(val);
            line.append(tag, right);

            const bar = document.createElement('span');
            bar.className = 'pt-acct-mini-bar';
            const fill = document.createElement('span');
            fill.className = 'pt-acct-mini-fill';
            fill.style.width = `${pct ?? 0}%`;
            fill.style.background = colorForTone(tone);
            bar.appendChild(fill);

            rowEl.append(line, bar);
            card.appendChild(rowEl);
          };

          addBarRow('5h', g.b5, g.cd5);
          addBarRow(wLbl, g.bw, g.cdW);
          forkGrid.appendChild(card);
        }
      }
    };

    const syncErrorBanner = (container, testId, anchorEl, scope, position = 'after') => {
      const existing = container.querySelector(`[data-testid="${testId}"]`);
      if (!lastRefreshError || !isEnabled() || isRemoteWindow()) {
        existing?.remove();
        return;
      }
      let bar = existing;
      if (!bar) {
        bar = document.createElement('div');
        bar.className = 'agy-fork-error-bar';
        bar.setAttribute('role', 'alert');
        bar.setAttribute('data-testid', testId);
        bar.setAttribute('data-scope', scope);
        bar.setAttribute('data-agy-powertools-root', 'fork-ui');
        const textEl = document.createElement('span');
        textEl.setAttribute('data-fork-role', 'error-text');
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'agy-fork-error-close';
        closeBtn.textContent = '×';
        closeBtn.addEventListener('click', e => {
          e.preventDefault();
          e.stopPropagation();
          lastRefreshError = '';
          syncDom();
        });
        bar.append(textEl, closeBtn);
        if (anchorEl && anchorEl.parentElement) {
          if (position === 'before') anchorEl.parentElement.insertBefore(bar, anchorEl);
          else anchorEl.parentElement.insertBefore(bar, anchorEl.nextSibling || null);
        } else {
          container.appendChild(bar);
        }
      }
      const textEl = bar.querySelector('[data-fork-role="error-text"]');
      if (textEl && textEl.textContent !== lastRefreshError) textEl.textContent = lastRefreshError;
      const closeBtn = bar.querySelector('.agy-fork-error-close');
      if (closeBtn) closeBtn.setAttribute('aria-label', L('dismissError'));
    };

    const syncPopoverRefreshButton = popover => {
      if (!popover) return;
      const nativeBtn = popover.querySelector('[data-testid="agy-popover-refresh-quotas"]');
      const existingForkBtn = popover.querySelector('[data-testid="agy-fork-popover-refresh-all"]');
      const isSsh = Boolean(isRemoteWindow() || popover.querySelector('[data-testid="agy-popover-ssh-badge"]'));
      const store = env.accounts?.();
      const shouldReplace = Boolean(isEnabled() && !isSsh && (isMultiAccount() || (store?.accounts?.length || 0) > 1));

      if (!shouldReplace || !nativeBtn || !nativeBtn.parentElement) {
        existingForkBtn?.remove();
        nativeBtn?.removeAttribute('data-agy-fork-replaced');
        return;
      }

      nativeBtn.setAttribute('data-agy-fork-replaced', 'true');
      let btn = existingForkBtn;
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'agy-fork-pop-refresh';
        btn.setAttribute('data-testid', 'agy-fork-popover-refresh-all');
        btn.setAttribute('data-agy-powertools-root', 'fork-ui');
        const ic = makeIconSpan('refresh', 14);
        ic.setAttribute('data-fork-role', 'pop-refresh-icon');
        btn.appendChild(ic);
        btn.addEventListener('click', e => {
          e.preventDefault();
          e.stopPropagation();
          void triggerRefresh('');
        });
        nativeBtn.parentElement.insertBefore(btn, nativeBtn.nextSibling || null);
      }

      const tip = L('refreshAllQuotas');
      btn.disabled = Boolean(busyKey);
      btn.setAttribute('aria-label', tip);
      btn.setAttribute('data-pt-tip', tip);
      btn.setAttribute('data-pt-tip-place', 'top');
      const ic = btn.querySelector('[data-fork-role="pop-refresh-icon"]');
      if (ic) ic.classList.toggle('agy-fork-spin', Boolean(busyKey));
    };

    const syncAddAccountDialog = dialog => {
      if (!dialog) return;
      const form = dialog.querySelector('form');
      if (!form) return;
      const isSsh = Boolean(isRemoteWindow());
      const existingTabs = form.querySelector('[data-testid="agy-fork-add-mode-tabs"]');
      const existingPanel = form.querySelector('[data-testid="agy-fork-import-panel"]');

      const restoreNativeChildren = () => {
        for (const ch of [...form.children]) {
          if (ch.getAttribute('data-agy-powertools-root') === 'fork-ui') continue;
          ch.removeAttribute('data-agy-fork-add-hidden');
        }
      };

      if (!isEnabled() || isSsh) {
        existingTabs?.remove();
        existingPanel?.remove();
        restoreNativeChildren();
        return;
      }

      let tabs = existingTabs;
      if (!tabs) {
        tabs = document.createElement('div');
        tabs.className = 'agy-fork-add-tabs';
        tabs.setAttribute('role', 'tablist');
        tabs.setAttribute('data-testid', 'agy-fork-add-mode-tabs');
        tabs.setAttribute('data-agy-powertools-root', 'fork-ui');

        const makeTab = (mode, testId) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'agy-fork-add-tab';
          btn.setAttribute('role', 'tab');
          btn.setAttribute('data-testid', testId);
          btn.setAttribute('data-mode', mode);
          btn.addEventListener('click', e => {
            e.preventDefault();
            if (importBusy || addModalMode === mode) return;
            addModalMode = mode;
            importError = '';
            syncAddAccountDialog(dialog);
          });
          return btn;
        };

        tabs.append(
          makeTab('google', 'agy-fork-add-tab-google'),
          makeTab('token', 'agy-fork-add-tab-token')
        );
        form.prepend(tabs);
      }

      const tabGoogle = tabs.querySelector('[data-testid="agy-fork-add-tab-google"]');
      const tabToken = tabs.querySelector('[data-testid="agy-fork-add-tab-token"]');
      if (tabGoogle) {
        if (tabGoogle.textContent !== L('tabGoogleLogin')) tabGoogle.textContent = L('tabGoogleLogin');
        tabGoogle.setAttribute('aria-selected', addModalMode === 'google' ? 'true' : 'false');
        tabGoogle.disabled = importBusy;
      }
      if (tabToken) {
        if (tabToken.textContent !== L('tabImportToken')) tabToken.textContent = L('tabImportToken');
        tabToken.setAttribute('aria-selected', addModalMode === 'token' ? 'true' : 'false');
        tabToken.disabled = importBusy;
      }

      if (addModalMode !== 'token') {
        restoreNativeChildren();
        if (existingPanel) existingPanel.style.display = 'none';
        return;
      }

      for (const ch of [...form.children]) {
        if (ch.getAttribute('data-agy-powertools-root') === 'fork-ui') continue;
        ch.setAttribute('data-agy-fork-add-hidden', 'true');
      }

      let panel = existingPanel;
      if (!panel) {
        panel = document.createElement('div');
        panel.className = 'agy-fork-import-panel';
        panel.setAttribute('data-testid', 'agy-fork-import-panel');
        panel.setAttribute('data-agy-powertools-root', 'fork-ui');

        const hint = document.createElement('div');
        hint.className = 'pt-muted';
        hint.style.lineHeight = '1.6';
        hint.setAttribute('data-fork-role', 'import-hint');

        const tokenWrap = document.createElement('label');
        tokenWrap.className = 'pt-stack';
        tokenWrap.style.gap = '6px';
        const tokenLbl = document.createElement('span');
        tokenLbl.className = 'pt-proxy-field-label';
        tokenLbl.setAttribute('data-fork-role', 'import-token-label');
        const tokenInput = document.createElement('textarea');
        tokenInput.className = 'agy-fork-import-textarea';
        tokenInput.setAttribute('data-testid', 'agy-fork-import-token-input');
        tokenInput.setAttribute('autocomplete', 'off');
        tokenInput.setAttribute('spellcheck', 'false');
        tokenInput.addEventListener('input', () => {
          if (importError) {
            importError = '';
            syncAddAccountDialog(dialog);
          }
        });
        tokenWrap.append(tokenLbl, tokenInput);

        const aliasWrap = document.createElement('label');
        aliasWrap.className = 'pt-stack';
        aliasWrap.style.gap = '6px';
        const aliasLbl = document.createElement('span');
        aliasLbl.className = 'pt-proxy-field-label';
        aliasLbl.setAttribute('data-fork-role', 'import-alias-label');
        const aliasInput = document.createElement('input');
        aliasInput.className = 'pt-acct-input';
        aliasInput.type = 'text';
        aliasInput.maxLength = 40;
        aliasInput.setAttribute('data-testid', 'agy-fork-import-alias-input');
        aliasWrap.append(aliasLbl, aliasInput);

        const errEl = document.createElement('div');
        errEl.className = 'text-error';
        errEl.setAttribute('role', 'alert');
        errEl.setAttribute('data-testid', 'agy-fork-import-error');
        errEl.style.fontSize = '12px';
        errEl.style.lineHeight = '1.45';
        errEl.style.display = 'none';

        const actions = document.createElement('div');
        actions.className = 'agy-fork-import-actions';

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'agy-fork-btn';
        cancelBtn.setAttribute('data-testid', 'agy-fork-import-cancel');
        cancelBtn.addEventListener('click', e => {
          e.preventDefault();
          if (importBusy) return;
          addModalMode = 'google';
          importError = '';
          const nativeCancel = dialog.querySelector('[data-testid="agy-add-account-cancel"]');
          if (nativeCancel) nativeCancel.click();
        });

        const submitBtn = document.createElement('button');
        submitBtn.type = 'button';
        submitBtn.className = 'agy-fork-btn primary';
        submitBtn.setAttribute('data-testid', 'agy-fork-import-submit');
        submitBtn.addEventListener('click', async e => {
          e.preventDefault();
          if (disposed || importBusy) return;
          const rt = String(tokenInput.value || '').trim();
          const al = String(aliasInput.value || '').trim();
          if (!rt) {
            importError = L('importEmptyError');
            syncAddAccountDialog(dialog);
            return;
          }
          importBusy = true;
          importError = '';
          syncAddAccountDialog(dialog);
          try {
            const res = await forkRequest('fork.importRefreshToken', {
              refreshToken: rt,
              alias: al,
              clientVersion: detectClientVersion()
            });
            if (disposed) return;
            if (!res?.ok) {
              importError = res?.error || '导入失败，请检查 Refresh Token 是否有效';
            } else {
              tokenInput.value = '';
              aliasInput.value = '';
              addModalMode = 'google';
              importError = '';
              await env.loadAccounts?.().catch?.(() => {});
              const nativeCancel = dialog.querySelector('[data-testid="agy-add-account-cancel"]');
              if (nativeCancel) nativeCancel.click();
            }
          } catch (err) {
            if (!disposed) importError = err?.message || '导入失败';
          } finally {
            importBusy = false;
            if (!disposed) syncDom();
          }
        });

        actions.append(cancelBtn, submitBtn);
        panel.append(hint, tokenWrap, aliasWrap, errEl, actions);
        tabs.insertAdjacentElement('afterend', panel);
      }

      panel.style.display = '';
      const hint = panel.querySelector('[data-fork-role="import-hint"]');
      if (hint && hint.textContent !== L('importTokenHint')) hint.textContent = L('importTokenHint');
      const tokenLbl = panel.querySelector('[data-fork-role="import-token-label"]');
      if (tokenLbl && tokenLbl.textContent !== L('importTokenLabel')) tokenLbl.textContent = L('importTokenLabel');
      const tokenInput = panel.querySelector('[data-testid="agy-fork-import-token-input"]');
      if (tokenInput) {
        tokenInput.placeholder = L('importTokenPlaceholder');
        tokenInput.disabled = importBusy;
      }
      const aliasLbl = panel.querySelector('[data-fork-role="import-alias-label"]');
      if (aliasLbl && aliasLbl.textContent !== L('importAliasLabel')) aliasLbl.textContent = L('importAliasLabel');
      const aliasInput = panel.querySelector('[data-testid="agy-fork-import-alias-input"]');
      if (aliasInput) {
        aliasInput.placeholder = L('importAliasPlaceholder');
        aliasInput.disabled = importBusy;
      }
      const errEl = panel.querySelector('[data-testid="agy-fork-import-error"]');
      if (errEl) {
        errEl.textContent = importError;
        errEl.style.display = importError ? '' : 'none';
      }
      const cancelBtn = panel.querySelector('[data-testid="agy-fork-import-cancel"]');
      if (cancelBtn) {
        if (cancelBtn.textContent !== L('importCancel')) cancelBtn.textContent = L('importCancel');
        cancelBtn.disabled = importBusy;
      }
      const submitBtn = panel.querySelector('[data-testid="agy-fork-import-submit"]');
      if (submitBtn) {
        const labelText = importBusy ? L('importSubmitting') : L('importSubmit');
        if (submitBtn.textContent !== labelText) submitBtn.textContent = labelText;
        submitBtn.disabled = importBusy;
      }
    };

    const syncDom = () => {
      if (disposed) return;
      ensureStyle();
      const overviews = document.querySelectorAll('[data-testid="agy-accounts-overview"]');
      for (const overview of overviews) {
        syncToolbar(overview);
        syncErrorBanner(overview, 'agy-fork-overview-error', overview.querySelector('.pt-toolbar'), 'overview', 'after');
        syncAccountItems(overview);
        syncUnifiedTableQuotas(overview);
      }
      const popovers = document.querySelectorAll('[data-testid="agy-account-popover"]');
      for (const popover of popovers) {
        syncPopoverRefreshButton(popover);
        syncErrorBanner(popover, 'agy-fork-popover-error', popover.querySelector('.pt-acct-pop-list'), 'popover', 'before');
        syncUnifiedPopoverQuotas(popover);
      }
      const addDialogs = document.querySelectorAll('[data-testid="agy-add-account-dialog"]');
      if (addDialogs.length === 0 && !importBusy) {
        addModalMode = 'google';
        importError = '';
      } else {
        for (const dialog of addDialogs) {
          syncAddAccountDialog(dialog);
        }
      }
    };

    const scheduleDomSync = () => {
      if (disposed || mountTimer) return;
      mountTimer = setTimeout(() => {
        mountTimer = null;
        syncDom();
      }, 40);
    };

    // Fallback: if upstream popover refresh button is ever clicked directly, also refresh inactive accounts
    document.addEventListener('click', event => {
      if (disposed || !isEnabled() || isRemoteWindow()) return;
      if (event.target?.closest?.('[data-testid="agy-fork-popover-refresh-all"]')) return;
      const popRefresh = event.target?.closest?.('[data-testid="agy-popover-refresh-quotas"]');
      if (!popRefresh) return;
      const store = env.accounts?.();
      const hasInactive = (store?.accounts || []).some(a => a && a.id !== store.activeId && !a.disabled && a.hasCredential !== false);
      if (!hasInactive) return;
      void forkRequest('fork.refreshRemoteQuotas', { accountId: '', clientVersion: detectClientVersion() })
        .then(res => {
          if (disposed) return null;
          lastRefreshError = formatRefreshErrorSummary(res);
          syncDom();
          if (res?.refreshed > 0) return env.loadAccounts?.();
          return null;
        })
        .catch(() => {});
    }, { capture: true, signal });

    let observer = null;
    if (typeof MutationObserver === 'function') {
      observer = new MutationObserver(records => {
        if (disposed) return;
        for (const r of records) {
          if (r.target?.closest?.('[data-agy-powertools-root="fork-ui"]')) continue;
          if (document.querySelector('[data-testid="agy-accounts-overview"], [data-testid="agy-account-popover"], [data-testid="agy-add-account-dialog"]')) {
            scheduleDomSync();
            return;
          }
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }

    const unsubEnv = typeof env.subscribe === 'function' ? env.subscribe(() => {
      if (disposed) return;
      syncSchedule();
      scheduleDomSync();
    }) : null;

    // Initial settings load
    void forkRequest('fork.settingsGet')
      .then(loaded => {
        if (disposed || !loaded || typeof loaded !== 'object') return;
        forkSettings = {
          accountAutoRefresh: Boolean(loaded.accountAutoRefresh),
          accountAutoRefreshMinutes: INTERVAL_OPTIONS.includes(Number(loaded.accountAutoRefreshMinutes))
            ? Number(loaded.accountAutoRefreshMinutes)
            : 30
        };
        syncSchedule();
        syncDom();
      })
      .catch(() => {
        syncSchedule();
        syncDom();
      });

    syncDom();
    countdownTimer = setInterval(() => {
      if (disposed || !isEnabled()) return;
      if (document.querySelector('[data-testid="agy-accounts-overview"], [data-testid="agy-account-popover"]')) {
        syncDom();
      }
    }, 30_000);
    countdownTimer?.unref?.();

    const runtime = {
      dispose() {
        if (disposed) return;
        disposed = true;
        stopSchedule();
        if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
        if (mountTimer) { clearTimeout(mountTimer); mountTimer = null; }
        observer?.disconnect?.();
        observer = null;
        unsubEnv?.();
        projectPathHandle?.dispose?.();
        orchestratorMenuHandle?.dispose?.();
        signalController.abort();
        for (const entry of pending.values()) {
          clearTimeout(entry.timer);
          entry.reject(new Error('Fork extension disposed'));
        }
        pending.clear();
        for (const el of document.querySelectorAll('[data-agy-powertools-root="fork-ui"], #agy-fork-ui-style')) {
          el.remove();
        }
        for (const el of document.querySelectorAll('[data-agy-fork-replaced="true"], [data-agy-fork-add-hidden="true"]')) {
          el.removeAttribute('data-agy-fork-replaced');
          el.removeAttribute('data-agy-fork-add-hidden');
        }
        if (activeRuntime === runtime) activeRuntime = null;
      }
    };
    activeRuntime = runtime;
    return runtime;
  }

  // Non-invasively intercept globalThis.__agyPanels assignment to capture live `env`
  let wrappedPanelsFactory = undefined;
  const wrapPanelsFactory = fn => {
    if (typeof fn !== 'function') return fn;
    return function agyForkPanelsProxy(env) {
      const panels = fn.call(this, env);
      try {
        const ext = bootWithEnv(env);
        if (panels && typeof panels.dispose === 'function' && ext) {
          const origDispose = panels.dispose.bind(panels);
          panels.dispose = () => {
            try { ext.dispose(); } catch {}
            return origDispose();
          };
        }
      } catch {}
      return panels;
    };
  };

  if (typeof globalThis.__agyPanels === 'function') {
    wrappedPanelsFactory = wrapPanelsFactory(globalThis.__agyPanels);
  }

  try {
    Object.defineProperty(globalThis, '__agyPanels', {
      configurable: true,
      enumerable: true,
      get() { return wrappedPanelsFactory; },
      set(next) { wrappedPanelsFactory = wrapPanelsFactory(next); }
    });
  } catch {}

  globalThis.__agyForkExtension = {
    version: FORK_EXT_VERSION,
    armed: true,
    bootWithEnv,
    dispose() {
      try { activeRuntime?.dispose?.(); } catch {}
      activeRuntime = null;
      globalThis.__agyForkExtension.armed = false;
    }
  };
})();

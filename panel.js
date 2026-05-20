document.addEventListener('DOMContentLoaded', () => {
  const state = {
    commands: [],
    databases: [],
    logs: [],
    regulars: [],
    songRequests: [],
    giveaways: [],
    chatMessages: [],
    apiIntegrations: [],
    widgets: [],
    teamMembers: [],
    teamPermissionDefinitions: [],
    moderationSettings: [],
    moderationPanel: 'overview',
    streamers: [],
    counts: {},
    setup: {},
    session: {},
    activeView: 'commands',
    editingCommandId: null,
    activeDatabaseId: null,
    pendingActionType: 'none',
    youtubePlayer: null,
    youtubePlayerReady: false,
    youtubeCurrentSongId: '',
    youtubeApiLoading: false,
    youtubeSkipInFlight: false,
    songCurrentIndex: 0,
    songVolume: 80,
    songPlaying: false,
    songShouldAutoPlay: false,
  };

  const els = {
    viewTitle: document.getElementById('view-title'),
    viewSubtitle: document.getElementById('view-subtitle'),
    content: document.querySelector('.nightbot-content'),
    sidebarUser: document.getElementById('sidebar-user'),
    search: document.getElementById('command-search'),
    table: document.getElementById('commands-table'),
    newCommandButton: document.getElementById('new-command-button'),
    backToCommands: document.getElementById('back-to-commands'),
    formTitle: document.getElementById('command-form-title'),
    cancelCommandButton: document.getElementById('cancel-command-button'),
    createForm: document.getElementById('command-create-form'),
    triggerInput: document.getElementById('new-command-trigger'),
    responseInput: document.getElementById('new-command-response'),
    levelSelect: document.getElementById('new-command-level'),
    cooldownInput: document.getElementById('new-command-cooldown'),
    userLevelField: document.getElementById('user-level-field'),
    cooldownField: document.getElementById('cooldown-field'),
    intervalEnabled: document.getElementById('new-command-interval-enabled'),
    intervalMinutes: document.getElementById('new-command-interval-minutes'),
    intervalMinutesField: document.getElementById('interval-minutes-field'),
    scheduleEnabled: document.getElementById('new-command-schedule-enabled'),
    scheduleFields: document.getElementById('schedule-fields'),
    commandTimezone: document.getElementById('new-command-timezone'),
    commandTimeStart: document.getElementById('new-command-time-start'),
    commandTimeEnd: document.getElementById('new-command-time-end'),
    categoryEnabled: document.getElementById('new-command-category-enabled'),
    categoryFields: document.getElementById('category-fields'),
    commandCategories: document.getElementById('new-command-categories'),
    triggerHelp: document.getElementById('trigger-help'),
    commandDatabaseSelect: document.getElementById('new-command-database'),
    commandDatabaseCreate: document.getElementById('new-command-database-create'),
    commandDatabaseName: document.getElementById('new-command-database-name'),
    commandDatabaseFields: document.getElementById('new-command-database-fields'),
    commandDatabaseHelp: document.getElementById('database-command-help'),
    commandApiSelect: document.getElementById('new-command-api'),
    commandApiHelp: document.getElementById('api-command-help'),
    aiToggle: document.getElementById('ai-toggle'),
    aiPanel: document.getElementById('ai-panel'),
    aiPrompt: document.getElementById('new-command-ai-prompt'),
    generateButton: document.getElementById('generate-command-button'),
    createButton: document.getElementById('create-command-button'),
    databaseForm: document.getElementById('database-form'),
    databaseName: document.getElementById('database-name'),
    databaseDescription: document.getElementById('database-description'),
    databaseFields: document.getElementById('database-fields'),
    databaseCreateButton: document.getElementById('database-create-button'),
    loyaltyHub: document.getElementById('loyalty-hub'),
    databasesDetail: document.getElementById('databases-detail'),
    backToLoyaltyHub: document.getElementById('back-to-loyalty-hub'),
    databaseSummary: document.getElementById('database-summary'),
    databaseBoard: document.getElementById('database-board'),
    databaseActiveName: document.getElementById('database-active-name'),
    databaseActiveDescription: document.getElementById('database-active-description'),
    databaseDeleteButton: document.getElementById('database-delete-button'),
    databaseRowForm: document.getElementById('database-row-form'),
    databaseTable: document.getElementById('database-table'),
    logsSearch: document.getElementById('logs-search'),
    logsList: document.getElementById('logs-list'),
    regularsList: document.getElementById('regulars-list'),
    teamForm: document.getElementById('team-form'),
    teamMemberId: document.getElementById('team-member-id'),
    teamTwitchLogin: document.getElementById('team-twitch-login'),
    teamDisplayName: document.getElementById('team-display-name'),
    teamRole: document.getElementById('team-role'),
    teamPermissionsGrid: document.getElementById('team-permissions-grid'),
    teamNotes: document.getElementById('team-notes'),
    teamSaveButton: document.getElementById('team-save-button'),
    teamCancelEdit: document.getElementById('team-cancel-edit'),
    teamCount: document.getElementById('team-count'),
    teamList: document.getElementById('team-list'),
    giveawayForm: document.getElementById('giveaway-form'),
    giveawayKeyword: document.getElementById('giveaway-keyword'),
    giveawaySubsWeight: document.getElementById('giveaway-subs-weight'),
    giveawayModsWeight: document.getElementById('giveaway-mods-weight'),
    giveawayVipsWeight: document.getElementById('giveaway-vips-weight'),
    giveawaySubsValue: document.getElementById('giveaway-subs-value'),
    giveawayModsValue: document.getElementById('giveaway-mods-value'),
    giveawayVipsValue: document.getElementById('giveaway-vips-value'),
    giveawayCreateButton: document.getElementById('giveaway-create-button'),
    giveawayActivePanel: document.getElementById('giveaway-active-panel'),
    giveawayHistoryList: document.getElementById('giveaway-history-list'),
    giveawayChatList: document.getElementById('giveaway-chat-list'),
    songCurrentTitle: document.getElementById('song-current-title'),
    songPlayer: document.getElementById('song-player'),
    songRequestsList: document.getElementById('song-requests-list'),
    songManualForm: document.getElementById('song-manual-form'),
    songManualUrl: document.getElementById('song-manual-url'),
    songControls: document.getElementById('song-controls'),
    songPrevButton: document.getElementById('song-prev-button'),
    songPlayButton: document.getElementById('song-play-button'),
    songNextButton: document.getElementById('song-next-button'),
    songVolumeInput: document.getElementById('song-volume-input'),
    moderationGrid: document.getElementById('moderation-grid'),
    apiForm: document.getElementById('api-form'),
    apiName: document.getElementById('api-name'),
    apiProvider: document.getElementById('api-provider'),
    apiBaseUrl: document.getElementById('api-base-url'),
    apiAuthHeader: document.getElementById('api-auth-header'),
    apiSecret: document.getElementById('api-secret'),
    apiNotes: document.getElementById('api-notes'),
    apiCreateButton: document.getElementById('api-create-button'),
    apiList: document.getElementById('api-list'),
    integrationsHub: document.getElementById('integrations-hub'),
    apisDetail: document.getElementById('apis-detail'),
    backToIntegrationsHub: document.getElementById('back-to-integrations-hub'),
    widgetHub: document.getElementById('widget-hub'),
    bingoWidgetDetail: document.getElementById('bingo-widget-detail'),
    backToWidgetHub: document.getElementById('back-to-widget-hub'),
    goalWidgetDetail: document.getElementById('goal-widget-detail'),
    backToGoalHub: document.getElementById('back-to-goal-hub'),
    telestratorWidgetDetail: document.getElementById('telestrator-widget-detail'),
    backToTelestratorHub: document.getElementById('back-to-telestrator-hub'),
    bingoForm: document.getElementById('bingo-form'),
    bingoTitle: document.getElementById('bingo-title'),
    bingoSize: document.getElementById('bingo-size'),
    bingoItems: document.getElementById('bingo-items'),
    bingoItemsHelp: document.getElementById('bingo-items-help'),
    bingoCreateButton: document.getElementById('bingo-create-button'),
    bingoList: document.getElementById('bingo-list'),
    goalForm: document.getElementById('goal-form'),
    goalType: document.getElementById('goal-type'),
    goalTitle: document.getElementById('goal-title'),
    goalCurrent: document.getElementById('goal-current'),
    goalTarget: document.getElementById('goal-target'),
    goalCaption: document.getElementById('goal-caption'),
    goalAccent: document.getElementById('goal-accent'),
    goalBackgroundMode: document.getElementById('goal-background-mode'),
    goalSolidBackgroundField: document.getElementById('goal-solid-background-field'),
    goalBackground: document.getElementById('goal-background'),
    goalGradientPanel: document.getElementById('goal-gradient-panel'),
    goalGradientColorCount: document.getElementById('goal-gradient-color-count'),
    goalGradientColor1: document.getElementById('goal-gradient-color-1'),
    goalBackground2: document.getElementById('goal-background-2'),
    goalGradientColor3Field: document.getElementById('goal-gradient-color-3-field'),
    goalGradientColor3: document.getElementById('goal-gradient-color-3'),
    goalGradientColor1Label: document.getElementById('goal-gradient-color-1-label'),
    goalGradientColor2Label: document.getElementById('goal-gradient-color-2-label'),
    goalGradientColor3Label: document.getElementById('goal-gradient-color-3-label'),
    goalGradientDirection: document.getElementById('goal-gradient-direction'),
    goalTextColor: document.getElementById('goal-text-color'),
    goalFont: document.getElementById('goal-font'),
    goalSize: document.getElementById('goal-size'),
    goalCreateButton: document.getElementById('goal-create-button'),
    goalList: document.getElementById('goal-list'),
    telestratorForm: document.getElementById('telestrator-form'),
    telestratorTitle: document.getElementById('telestrator-title'),
    telestratorWidth: document.getElementById('telestrator-width'),
    telestratorHeight: document.getElementById('telestrator-height'),
    telestratorCreateButton: document.getElementById('telestrator-create-button'),
    telestratorList: document.getElementById('telestrator-list'),
    dashboardSession: document.getElementById('dashboard-session'),
    dashboardActiveChannel: document.getElementById('dashboard-active-channel'),
    dashboardStreamerCount: document.getElementById('dashboard-streamer-count'),
    dashboardCommandCount: document.getElementById('dashboard-command-count'),
    dashboardDatabaseCount: document.getElementById('dashboard-database-count'),
    dashboardBotStatus: document.getElementById('dashboard-bot-status'),
    dashboardBotDetail: document.getElementById('dashboard-bot-detail'),
    dashboardBotAuthorize: document.getElementById('dashboard-bot-authorize'),
    modal: document.getElementById('sunrise-modal'),
    modalTitle: document.getElementById('sunrise-modal-title'),
    modalMessage: document.getElementById('sunrise-modal-message'),
    modalCancel: document.getElementById('sunrise-modal-cancel'),
    modalConfirm: document.getElementById('sunrise-modal-confirm'),
    navItems: Array.from(document.querySelectorAll('.nightbot-nav-item')),
    panels: Array.from(document.querySelectorAll('.nightbot-view')),
  };

  const enhancedSelects = new WeakMap();

  const viewCopy = {
    dashboard: ['Dashboard', 'Resumen general del canal y del estado del bot.'],
    commands: ['Comandos', 'Comandos personalizados que disparan respuestas en el chat.'],
    'new-command': ['Nuevo comando', 'Crea un comando personalizado para el chat.'],
    databases: ['Puntos y datos', 'Guarda puntos, rankings, inventarios e informacion propia del canal.'],
    giveaways: ['Giveaways', 'Sorteos y dinamicas del canal.'],
    logs: ['Logs', 'Actividad reciente del bot y del panel.'],
    regulars: ['Regulars', 'Ranking de usuarios por mensajes enviados en el chat.'],
    team: ['Equipo', 'Permisos para que moderadores usen el panel de SunriseBOT.'],
    songrequests: ['Song Requests', 'Cola musical enviada por el chat con !sr link.'],
    moderation: ['Moderacion', 'Herramientas para cuidar el chat.'],
    widgets: ['OBS Widgets', 'Overlays interactivos para usar en OBS.'],
    socials: ['Redes', 'Conecta redes sociales para publicar y comunicar desde SunriseBOT.'],
    integrations: ['Integraciones', 'APIs externas y conexiones para comandos dinamicos.'],
  };

  init().catch((error) => {
    console.error(error);
    els.table.innerHTML = '<div class="nightbot-table-empty">No se pudo cargar el panel.</div>';
  });

  async function init() {
    attachListeners();
    await loadState();
    renderCommands();
    setView('commands');
    window.setInterval(refreshGiveawayLiveState, 5000);
  }

  function attachListeners() {
    els.navItems.forEach((item) => {
      item.addEventListener('click', () => {
        setView(item.dataset.view || 'commands');
      });
    });

    els.search.addEventListener('input', renderCommands);
    els.table.addEventListener('click', handleTableAction);
    els.newCommandButton.addEventListener('click', () => {
      resetCreateForm();
      setView('new-command');
      els.triggerInput.focus();
    });
    els.backToCommands.addEventListener('click', () => setView('commands'));
    els.cancelCommandButton.addEventListener('click', () => setView('commands'));
    els.aiToggle.addEventListener('click', toggleAiPanel);
    els.generateButton.addEventListener('click', handleGenerateCommand);
    els.createForm.addEventListener('submit', handleCreateCommand);
    els.intervalEnabled.addEventListener('change', syncIntervalFields);
    els.scheduleEnabled.addEventListener('change', syncCommandConditionFields);
    els.categoryEnabled.addEventListener('change', syncCommandConditionFields);
    els.commandDatabaseSelect.addEventListener('change', renderCommandDatabaseHelper);
    els.commandApiSelect.addEventListener('change', renderCommandApiHelper);
    els.loyaltyHub.addEventListener('click', handleLoyaltyHubClick);
    els.backToLoyaltyHub.addEventListener('click', showLoyaltyHub);
    els.databaseForm.addEventListener('submit', handleCreateDatabase);
    els.databaseSummary.addEventListener('click', handleDatabaseSummaryClick);
    els.databaseDeleteButton.addEventListener('click', handleDeleteDatabase);
    els.databaseRowForm.addEventListener('submit', handleCreateDatabaseRow);
    els.databaseTable.addEventListener('click', handleDatabaseTableClick);
    els.logsSearch.addEventListener('input', renderLogs);
    els.teamForm.addEventListener('submit', handleSaveTeamMember);
    els.teamCancelEdit.addEventListener('click', resetTeamForm);
    els.teamList.addEventListener('click', handleTeamListClick);
    els.giveawayForm.addEventListener('submit', handleCreateGiveaway);
    els.giveawayActivePanel.addEventListener('click', handleGiveawayAction);
    els.giveawayHistoryList.addEventListener('click', handleGiveawayAction);
    [els.giveawaySubsWeight, els.giveawayModsWeight, els.giveawayVipsWeight].forEach((slider) => {
      slider.addEventListener('input', syncGiveawaySliders);
    });
    els.songRequestsList.addEventListener('click', handleSongRequestClick);
    els.songManualForm.addEventListener('submit', handleManualSongRequest);
    els.songPrevButton.addEventListener('click', previousSong);
    els.songPlayButton.addEventListener('click', toggleSongPlayback);
    els.songNextButton.addEventListener('click', nextSong);
    els.songVolumeInput.addEventListener('input', handleSongVolume);
    els.moderationGrid.addEventListener('click', handleModerationClick);
    els.moderationGrid.addEventListener('change', handleModerationChange);
    els.moderationGrid.addEventListener('submit', (event) => {
      const form = event.target.closest('[data-moderation-action="add-blacklist-rule"]');
      if (!form) return;
      event.preventDefault();
      void handleBlacklistSubmit(form);
    });
    els.apiForm.addEventListener('submit', handleCreateApiIntegration);
    els.apiList.addEventListener('click', handleApiIntegrationClick);
    els.integrationsHub.addEventListener('click', handleIntegrationsHubClick);
    els.backToIntegrationsHub.addEventListener('click', showIntegrationsHub);
    els.widgetHub.addEventListener('click', handleWidgetHubClick);
    els.backToWidgetHub.addEventListener('click', showWidgetHub);
    els.backToGoalHub.addEventListener('click', showWidgetHub);
    els.backToTelestratorHub.addEventListener('click', showWidgetHub);
    els.bingoForm.addEventListener('submit', handleCreateBingo);
    els.bingoSize.addEventListener('change', syncBingoHelp);
    els.bingoList.addEventListener('click', handleBingoAction);
    els.goalForm.addEventListener('submit', handleCreateGoal);
    els.goalBackgroundMode.addEventListener('change', syncGoalBackgroundControls);
    els.goalGradientColorCount.addEventListener('change', syncGoalBackgroundControls);
    els.goalGradientDirection.addEventListener('change', syncGoalBackgroundControls);
    els.goalList.addEventListener('click', handleGoalAction);
    els.telestratorForm.addEventListener('submit', handleCreateTelestrator);
    els.telestratorList.addEventListener('click', handleTelestratorAction);
    document.addEventListener('click', () => closeAllEnhancedSelects());
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeAllEnhancedSelects();
    });
    syncGoalBackgroundControls();
  }

  async function loadState() {
    const response = await fetch('/api/state');
    const data = await response.json();

    state.commands = Array.isArray(data.commands) ? data.commands : [];
    state.databases = Array.isArray(data.databases) ? data.databases : [];
    state.logs = Array.isArray(data.logs) ? data.logs : [];
    state.regulars = Array.isArray(data.regulars) ? data.regulars : [];
    state.songRequests = Array.isArray(data.songRequests) ? data.songRequests : [];
    state.giveaways = Array.isArray(data.giveaways) ? data.giveaways : [];
    state.chatMessages = Array.isArray(data.chatMessages) ? data.chatMessages : [];
    state.apiIntegrations = Array.isArray(data.apiIntegrations) ? data.apiIntegrations : [];
    state.widgets = Array.isArray(data.widgets) ? data.widgets : [];
    state.teamMembers = Array.isArray(data.teamMembers) ? data.teamMembers : [];
    state.teamPermissionDefinitions = Array.isArray(data.teamPermissionDefinitions) ? data.teamPermissionDefinitions : [];
    state.moderationSettings = Array.isArray(data.moderationSettings) ? data.moderationSettings : [];
    state.streamers = Array.isArray(data.streamers) ? data.streamers : [];
    state.counts = data.counts || {};
    state.setup = data.setup || {};
    state.session = data.session || {};
    state.activeDatabaseId = state.databases[0]?.id || null;
    const twitch = data.streamer?.twitch || {};
    els.sidebarUser.textContent = state.session.user || twitch.login || twitch.channelName || 'tangov91';
    renderDatabases();
    renderCommandDatabaseOptions();
    renderCommandApiOptions();
    renderLogs();
    renderRegulars();
    renderTeam();
    renderGiveaways();
    syncGiveawaySliders();
    renderSongRequests();
    renderModeration();
    renderApiIntegrations();
    renderBingos();
    renderTelestrators();
    renderDashboard();
    enhanceSelects();
    syncRangeProgress(els.songVolumeInput);
  }

  function enhanceSelects(root = document) {
    root.querySelectorAll('select').forEach((select) => {
      if (enhancedSelects.has(select)) {
        refreshEnhancedSelect(select);
        return;
      }

      const shell = document.createElement('div');
      shell.className = 'sunrise-select-shell';

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'sunrise-select-button';
      button.setAttribute('aria-haspopup', 'listbox');
      button.setAttribute('aria-expanded', 'false');

      const menu = document.createElement('div');
      menu.className = 'sunrise-select-menu';
      menu.setAttribute('role', 'listbox');
      menu.hidden = true;

      shell.append(button, menu);
      select.classList.add('native-select-hidden');
      select.insertAdjacentElement('afterend', shell);
      enhancedSelects.set(select, { shell, button, menu });

      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (select.disabled) return;

        const shouldOpen = menu.hidden;
        closeAllEnhancedSelects(select);
        menu.hidden = !shouldOpen;
        button.setAttribute('aria-expanded', String(shouldOpen));
        shell.classList.toggle('is-open', shouldOpen);
      });

      menu.addEventListener('click', (event) => {
        const option = event.target.closest('[data-select-value]');
        if (!option || option.hasAttribute('disabled')) return;

        select.value = option.dataset.selectValue;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        closeEnhancedSelect(select);
        refreshEnhancedSelect(select);
      });

      select.addEventListener('change', () => refreshEnhancedSelect(select));
      refreshEnhancedSelect(select);
    });
  }

  function refreshEnhancedSelect(select) {
    const enhanced = enhancedSelects.get(select);
    if (!enhanced) return;

    const { shell, button, menu } = enhanced;
    const selectedOption = select.selectedOptions?.[0] || select.options[select.selectedIndex] || select.options[0];
    button.textContent = selectedOption?.textContent || 'Seleccionar';
    button.disabled = select.disabled;
    shell.classList.toggle('is-disabled', select.disabled);

    menu.innerHTML = Array.from(select.options).map((option) => `
      <button
        class="sunrise-select-option ${option.selected ? 'is-selected' : ''}"
        type="button"
        role="option"
        data-select-value="${escapeHtml(option.value)}"
        aria-selected="${option.selected ? 'true' : 'false'}"
        ${option.disabled ? 'disabled' : ''}
      >${escapeHtml(option.textContent || option.value)}</button>
    `).join('');
  }

  function closeEnhancedSelect(select) {
    const enhanced = enhancedSelects.get(select);
    if (!enhanced) return;
    enhanced.menu.hidden = true;
    enhanced.button.setAttribute('aria-expanded', 'false');
    enhanced.shell.classList.remove('is-open');
  }

  function closeAllEnhancedSelects(exceptSelect) {
    document.querySelectorAll('select').forEach((select) => {
      if (select !== exceptSelect) closeEnhancedSelect(select);
    });
  }

  function syncRangeProgress(input) {
    if (!input) return;
    const min = Number(input.min || 0);
    const max = Number(input.max || 100);
    const value = Number(input.value || 0);
    const progress = max > min ? ((value - min) / (max - min)) * 100 : 0;
    input.style.setProperty('--range-progress', `${Math.max(0, Math.min(100, progress))}%`);
  }

  function setView(viewName) {
    state.activeView = viewName;
    const copy = viewCopy[viewName] || viewCopy.commands;

    els.viewTitle.textContent = copy[0];
    els.viewSubtitle.textContent = copy[1];

    els.navItems.forEach((item) => {
      item.classList.toggle('active', item.dataset.view === viewName);
    });

    els.panels.forEach((panel) => {
      panel.classList.toggle('active', panel.dataset.viewPanel === viewName);
    });

    els.content.classList.toggle('is-create-view', viewName === 'new-command');
  }

  function toggleAiPanel() {
    const nextOpen = els.aiPanel.hidden;
    els.aiPanel.hidden = !nextOpen;
    els.aiToggle.classList.toggle('active', nextOpen);
    els.aiToggle.textContent = nextOpen ? 'Hide Create With AI' : 'Create With AI';
    els.aiToggle.setAttribute('aria-expanded', String(nextOpen));

    if (nextOpen) {
      els.aiPrompt.focus();
    }
  }

  function renderCommands() {
    const query = normalize(els.search.value);
    const commands = state.commands
      .filter((command) => {
        if (!query) return true;
        return [command.trigger, command.title, command.template, command.goal, command.notes]
          .map(normalize)
          .some((value) => value.includes(query));
      })
      .sort((left, right) => {
        return String(left.trigger || '').localeCompare(String(right.trigger || ''), 'es', { sensitivity: 'base' });
      });

    if (!commands.length) {
      els.table.innerHTML = '<div class="nightbot-table-empty">No hay comandos para mostrar.</div>';
      return;
    }

    const rows = commands.map(renderCommandRow).join('');
    els.table.innerHTML = `
      <div class="nightbot-table-head">
        <span>Command</span>
        <span>Message</span>
        <span>User-Level</span>
        <span>Actions</span>
      </div>
      ${rows}
      <div class="nightbot-table-footer">
        <button class="icon-button" type="button" aria-label="Pagina anterior">&lt;</button>
        <span>Page 1 of 1</span>
        <button class="icon-button" type="button" aria-label="Pagina siguiente">&gt;</button>
      </div>
    `;
  }

  function renderDashboard() {
    els.dashboardSession.textContent = state.session.authenticated ? `Conectado como @${state.session.user}` : 'Sesion local';
    els.dashboardActiveChannel.textContent = state.session.user ? `Canal activo: ${state.session.user}` : 'Canal activo local';
    els.dashboardStreamerCount.textContent = String(state.streamers.length || 1);
    els.dashboardCommandCount.textContent = String(state.counts.commands ?? state.commands.length);
    els.dashboardDatabaseCount.textContent = String(state.counts.databases ?? state.databases.length);
    const botSetup = state.setup?.twitchBot || {};
    const botReady = Boolean(botSetup.ready);
    const needsModeration = /faltan permisos extra de moderacion/i.test(botSetup.detail || '');
    els.dashboardBotStatus.textContent = botReady ? 'Conectado' : 'Requiere autorizacion';
    els.dashboardBotDetail.textContent = botSetup.detail || 'Conecta la cuenta bot para leer y escribir en Twitch.';
    els.dashboardBotAuthorize.textContent = needsModeration ? 'Dar permisos de moderacion' : 'Reautorizar bot';
    els.dashboardBotAuthorize.hidden = botReady && !needsModeration;
  }

  function renderRegulars() {
    if (!els.regularsList) return;
    const regulars = [...state.regulars]
      .sort((left, right) => Number(right.messageCount || 0) - Number(left.messageCount || 0));

    if (!regulars.length) {
      els.regularsList.innerHTML = '<div class="nightbot-table-empty">Todavia no hay mensajes contados. Cuando el chat hable, SunriseBOT armara este ranking.</div>';
      return;
    }

    els.regularsList.innerHTML = regulars.map((regular, index) => `
      <article class="ranking-row">
        <span class="ranking-position">#${index + 1}</span>
        <strong>@${escapeHtml(regular.displayName || regular.login || 'usuario')}</strong>
        <span>${Number(regular.messageCount || 0).toLocaleString('es-AR')} mensajes</span>
        <small>Ultimo mensaje: ${formatDate(regular.lastMessageAt)}</small>
      </article>
    `).join('');
  }

  function getTeamPermissionDefinitions() {
    return state.teamPermissionDefinitions.length
      ? state.teamPermissionDefinitions
      : [
        { id: 'commands.manage', label: 'Comandos' },
        { id: 'songs.manage', label: 'Song Requests' },
        { id: 'giveaways.manage', label: 'Giveaways' },
        { id: 'moderation.manage', label: 'Moderacion' },
        { id: 'points.manage', label: 'Puntos y datos' },
        { id: 'widgets.manage', label: 'OBS Widgets' },
        { id: 'integrations.manage', label: 'Integraciones' },
        { id: 'logs.view', label: 'Ver logs' },
      ];
  }

  function getTeamRoleLabel(role) {
    const labels = {
      moderator: 'Moderador',
      manager: 'Manager',
      viewer: 'Solo lectura',
    };
    return labels[role] || 'Moderador';
  }

  function getSelectedTeamPermissions() {
    if (!els.teamPermissionsGrid) return [];
    return Array.from(els.teamPermissionsGrid.querySelectorAll('input[type="checkbox"]:checked'))
      .map((input) => input.value)
      .filter(Boolean);
  }

  function renderTeamPermissions(selectedPermissions = getSelectedTeamPermissions()) {
    if (!els.teamPermissionsGrid) return;
    const selected = new Set(selectedPermissions);
    els.teamPermissionsGrid.innerHTML = getTeamPermissionDefinitions().map((permission) => `
      <label class="team-permission-option">
        <input type="checkbox" value="${escapeHtml(permission.id)}" ${selected.has(permission.id) ? 'checked' : ''} />
        <span>${escapeHtml(permission.label)}</span>
      </label>
    `).join('');
  }

  function renderTeam() {
    if (!els.teamList) return;
    renderTeamPermissions();
    const members = [...state.teamMembers].sort((left, right) => {
      return String(left.twitchLogin || '').localeCompare(String(right.twitchLogin || ''), 'es', { sensitivity: 'base' });
    });

    els.teamCount.textContent = `${members.length} ${members.length === 1 ? 'usuario' : 'usuarios'}`;

    if (!members.length) {
      els.teamList.innerHTML = `
        <div class="nightbot-table-empty">
          Todavia no hay moderadores con acceso. Agrega un usuario de Twitch a la izquierda y elige que puede gestionar.
        </div>
      `;
      return;
    }

    els.teamList.innerHTML = `
      <div class="team-table-head">
        <span>Usuario</span>
        <span>Permisos</span>
        <span>Rol</span>
        <span>Acciones</span>
      </div>
      ${members.map((member) => {
        const permissions = Array.isArray(member.permissions) ? member.permissions : [];
        const permissionLabels = permissions
          .map((permissionId) => getTeamPermissionDefinitions().find((permission) => permission.id === permissionId)?.label || permissionId);

        return `
          <article class="team-row ${member.enabled === false ? 'is-disabled' : ''}" data-team-member-id="${escapeHtml(member.id)}">
            <div>
              <strong>@${escapeHtml(member.twitchLogin || 'usuario')}</strong>
              <small>${escapeHtml(member.displayName || member.notes || 'Sin nombre visible')}</small>
            </div>
            <div class="team-permission-chips">
              ${permissionLabels.length
                ? permissionLabels.map((label) => `<mark>${escapeHtml(label)}</mark>`).join('')
                : '<span>Sin permisos activos</span>'}
            </div>
            <span class="team-role-pill">${escapeHtml(getTeamRoleLabel(member.role))}</span>
            <div class="team-actions">
              <button class="icon-button" type="button" data-team-action="edit" data-team-member-id="${escapeHtml(member.id)}" aria-label="Editar permisos de ${escapeHtml(member.twitchLogin || '')}">&#9998;</button>
              <button class="icon-button danger" type="button" data-team-action="delete" data-team-member-id="${escapeHtml(member.id)}" aria-label="Eliminar acceso de ${escapeHtml(member.twitchLogin || '')}">&#128465;</button>
            </div>
          </article>
        `;
      }).join('')}
    `;
  }

  function resetTeamForm() {
    if (!els.teamForm) return;
    els.teamForm.reset();
    els.teamMemberId.value = '';
    els.teamSaveButton.textContent = 'Guardar permisos';
    els.teamCancelEdit.hidden = true;
    renderTeamPermissions([]);
  }

  function openTeamEdit(member) {
    if (!member) return;
    els.teamMemberId.value = member.id || '';
    els.teamTwitchLogin.value = member.twitchLogin || '';
    els.teamDisplayName.value = member.displayName || '';
    els.teamRole.value = member.role || 'moderator';
    els.teamNotes.value = member.notes || '';
    els.teamSaveButton.textContent = 'Guardar cambios';
    els.teamCancelEdit.hidden = false;
    renderTeamPermissions(Array.isArray(member.permissions) ? member.permissions : []);
    els.teamTwitchLogin.focus();
  }

  async function handleSaveTeamMember(event) {
    event.preventDefault();
    const memberId = els.teamMemberId.value.trim();
    const permissions = getSelectedTeamPermissions();

    if (!els.teamTwitchLogin.value.trim()) {
      await notify('Escribe el usuario de Twitch del moderador.', 'Equipo');
      return;
    }

    if (!permissions.length) {
      await notify('Elige al menos un permiso para este usuario.', 'Equipo');
      return;
    }

    const payload = {
      twitchLogin: els.teamTwitchLogin.value,
      displayName: els.teamDisplayName.value,
      role: els.teamRole.value,
      permissions,
      notes: els.teamNotes.value,
    };

    try {
      const saved = await requestJson(memberId ? `/api/team-members/${encodeURIComponent(memberId)}` : '/api/team-members', {
        method: memberId ? 'PUT' : 'POST',
        body: payload,
      });

      state.teamMembers = memberId
        ? state.teamMembers.map((member) => member.id === saved.id ? saved : member)
        : [...state.teamMembers, saved];

      resetTeamForm();
      renderTeam();
      await notify(memberId ? 'Permisos actualizados.' : 'Moderador agregado al equipo.', 'Equipo SunriseBOT');
    } catch (error) {
      console.warn('No pude guardar el miembro del equipo.', error);
      await notify('No pude guardar esos permisos. Revisa que el usuario no este duplicado.', 'Equipo');
    }
  }

  async function handleTeamListClick(event) {
    const button = event.target.closest('[data-team-action]');
    if (!button) return;

    const memberId = button.dataset.teamMemberId;
    const member = state.teamMembers.find((item) => item.id === memberId);
    if (!member) return;

    if (button.dataset.teamAction === 'edit') {
      openTeamEdit(member);
      return;
    }

    if (button.dataset.teamAction === 'delete') {
      const confirmed = await showModal({
        title: `Quitar acceso a @${member.twitchLogin}?`,
        message: 'Este usuario dejara de poder gestionar SunriseBOT cuando activemos el login de moderadores.',
        confirmLabel: 'Quitar acceso',
        cancelLabel: 'Cancelar',
      });
      if (!confirmed) return;

      try {
        await requestJson(`/api/team-members/${encodeURIComponent(memberId)}`, { method: 'DELETE' });
        state.teamMembers = state.teamMembers.filter((item) => item.id !== memberId);
        if (els.teamMemberId.value === memberId) {
          resetTeamForm();
        }
        renderTeam();
        await notify('Acceso eliminado.', 'Equipo SunriseBOT');
      } catch (error) {
        console.warn('No pude eliminar el miembro del equipo.', error);
        await notify('No pude eliminar ese acceso.', 'Equipo');
      }
    }
  }

  function renderGiveaways() {
    if (!els.giveawayActivePanel || !els.giveawayHistoryList) return;
    const giveaways = [...state.giveaways]
      .sort((left, right) => new Date(right.createdAt || 0).getTime() - new Date(left.createdAt || 0).getTime());
    const activeGiveaways = giveaways.filter((giveaway) => giveaway.status === 'active');

    if (!activeGiveaways.length) {
      els.giveawayActivePanel.innerHTML = `
        <div class="giveaway-empty">
          <span class="database-kicker">Sin sorteo activo</span>
          <h2>Prepara una palabra y dale inicio.</h2>
          <p>Cuando el sorteo este activo, SunriseBOT escuchara el chat y agregara participantes automaticamente.</p>
        </div>
      `;
    } else {
      els.giveawayActivePanel.innerHTML = `
        <div class="giveaway-active-head giveaway-active-compact">
          <span class="status-pill-success">Activo</span>
          <strong class="giveaway-count">${activeGiveaways.length} ${activeGiveaways.length === 1 ? 'sorteo' : 'sorteos'}</strong>
        </div>
        <div class="giveaway-active-list">
          ${activeGiveaways.map((giveaway) => {
            const participants = Array.isArray(giveaway.participants) ? giveaway.participants.length : 0;
            return `
              <article>
                <strong>${escapeHtml(giveaway.keyword)}</strong>
                <span>${participants} participantes</span>
              </article>
            `;
          }).join('')}
        </div>
      `;
    }

    const visibleGiveaways = giveaways.slice(0, 12);
    els.giveawayHistoryList.innerHTML = visibleGiveaways.length
      ? visibleGiveaways.map((giveaway) => renderGiveawayListRow(giveaway)).join('')
      : '<div class="nightbot-table-empty">Todavia no hay sorteos creados.</div>';

    renderGiveawayChat();
  }

  function renderGiveawayChat() {
    if (!els.giveawayChatList) return;
    const messages = [...state.chatMessages]
      .sort((left, right) => new Date(right.createdAt || 0).getTime() - new Date(left.createdAt || 0).getTime())
      .slice(0, 40);

    if (!messages.length) {
      els.giveawayChatList.innerHTML = '<div class="nightbot-table-empty">Esperando mensajes del chat...</div>';
      return;
    }

    els.giveawayChatList.innerHTML = messages.map((message) => `
      <article class="giveaway-chat-message">
        <div>
          <strong>@${escapeHtml(message.displayName || message.login || 'usuario')}</strong>
          <small>${formatDate(message.createdAt)}</small>
        </div>
        <p>${escapeHtml(message.text || '')}</p>
      </article>
    `).join('');
  }

  function syncGiveawaySliders() {
    const sliders = [
      [els.giveawaySubsWeight, els.giveawaySubsValue],
      [els.giveawayModsWeight, els.giveawayModsValue],
      [els.giveawayVipsWeight, els.giveawayVipsValue],
    ];

    sliders.forEach(([slider, label]) => {
      const value = Math.max(1, Number(slider.value || 1) || 1);
      label.textContent = `x${value}`;
      slider.style.setProperty('--slider-progress', `${((value - 1) / 9) * 100}%`);
      syncRangeProgress(slider);
    });
  }

  async function refreshGiveawayLiveState() {
    if (state.activeView !== 'giveaways') return;

    try {
      const response = await fetch('/api/state');
      const data = await response.json();
      state.giveaways = Array.isArray(data.giveaways) ? data.giveaways : state.giveaways;
      state.chatMessages = Array.isArray(data.chatMessages) ? data.chatMessages : state.chatMessages;
      renderGiveaways();
    } catch (error) {
      console.warn('No pude refrescar el chat del sorteo.', error);
    }
  }

  function renderGiveawayHistoryRow(giveaway) {
    const winner = giveaway.winner?.login || giveaway.winner?.displayName || '';
    const participants = Array.isArray(giveaway.participants) ? giveaway.participants.length : 0;
    const statusText = giveaway.status === 'ended' ? 'Finalizado' : 'Cancelado';
    return `
      <article class="giveaway-history-row">
        <div>
          <strong>${escapeHtml(giveaway.keyword || 'sorteo')}</strong>
          <small>${formatDate(giveaway.createdAt)} · ${participants} participantes</small>
        </div>
        <span>${escapeHtml(statusText)}</span>
        <span>${winner ? `@${escapeHtml(winner)}` : 'Sin ganador'}</span>
      </article>
    `;
  }

  function renderGiveawayListRow(giveaway) {
    const winner = giveaway.winner?.login || giveaway.winner?.displayName || '';
    const participants = Array.isArray(giveaway.participants) ? giveaway.participants.length : 0;
    const statusText = giveaway.status === 'active'
      ? '<span class="status-pill-success">Activo</span>'
      : giveaway.status === 'ended'
        ? 'Finalizado'
        : 'Cancelado';
    const actionCell = giveaway.status === 'active'
      ? `
        <span class="giveaway-row-actions">
          <button class="giveaway-action-button is-danger" type="button" data-giveaway-action="cancel" data-giveaway-id="${escapeHtml(giveaway.id)}" aria-label="Cancelar sorteo ${escapeHtml(giveaway.keyword || '')}">x</button>
          <button class="giveaway-action-button is-success" type="button" data-giveaway-action="draw" data-giveaway-id="${escapeHtml(giveaway.id)}" aria-label="Elegir ganador de ${escapeHtml(giveaway.keyword || '')}">✓</button>
        </span>
      `
      : `<span>${winner ? `@${escapeHtml(winner)}` : 'Sin ganador'}</span>`;

    return `
      <article class="giveaway-history-row">
        <div>
          <strong>${escapeHtml(giveaway.keyword || 'sorteo')}</strong>
          <small>${formatDate(giveaway.createdAt)} · ${participants} participantes</small>
        </div>
        <span>${statusText}</span>
        ${actionCell}
      </article>
    `;
  }

  function renderSongRequests() {
    if (!els.songRequestsList || !els.songPlayer) return;
    const requests = [...state.songRequests].sort((left, right) => {
      return new Date(left.createdAt || 0).getTime() - new Date(right.createdAt || 0).getTime();
    });
    state.songCurrentIndex = Math.max(0, Math.min(state.songCurrentIndex, Math.max(0, requests.length - 1)));
    const current = requests[state.songCurrentIndex] || null;
    const currentVideoId = current ? getYouTubeVideoId(current.url) : '';

    els.songCurrentTitle.textContent = current ? `Reproduciendo pedido de @${current.requestedBy || 'usuario'}` : 'Todavia no hay canciones';
    els.songControls.hidden = !current;
    if (!current) {
      destroyYouTubePlayer();
      els.songPlayer.innerHTML = '<span>La cola esta vacia.</span>';
      els.songRequestsList.innerHTML = '<div class="nightbot-table-empty">No hay canciones en cola. El chat puede usar !sr link.</div>';
      state.youtubeCurrentSongId = '';
      return;
    }

    if (currentVideoId) {
      if (state.youtubeCurrentSongId !== current.id) {
        destroyYouTubePlayer();
        els.songPlayer.innerHTML = '<div id="youtube-song-player" class="youtube-song-player"></div>';
        ensureYouTubePlayer(currentVideoId, current.id);
      }
    } else {
      destroyYouTubePlayer();
      els.songPlayer.innerHTML = `<a class="button button-primary" href="${escapeHtml(current.url)}" target="_blank" rel="noreferrer">Abrir cancion</a>`;
      state.youtubeCurrentSongId = '';
    }

    els.songRequestsList.innerHTML = requests.map((request, index) => `
      <article class="song-row ${index === state.songCurrentIndex ? 'active' : ''}">
        <span class="song-index">${index === state.songCurrentIndex ? 'Now' : `#${index + 1}`}</span>
        <div>
          <strong>${escapeHtml(getSongTitle(request))}</strong>
          <small>Pedido por @${escapeHtml(request.requestedBy || 'usuario')} &middot; ${formatDate(request.createdAt)}</small>
        </div>
        <a href="${escapeHtml(request.url)}" target="_blank" rel="noreferrer">Abrir</a>
        <button class="song-mini-button song-mini-play" type="button" data-song-action="play-index" data-song-index="${index}" aria-label="Reproducir ${escapeHtml(getSongTitle(request))}">▶</button>
        <button class="icon-button" type="button" data-song-action="delete" data-song-id="${escapeHtml(request.id)}" aria-label="Eliminar cancion">&#128465;</button>
      </article>
    `).join('');
  }

  function renderModeration() {
    if (!els.moderationGrid) return;
    if (!state.moderationSettings.length) {
      els.moderationGrid.innerHTML = '<div class="nightbot-table-empty">No hay reglas de moderacion configuradas.</div>';
      return;
    }

    if (state.moderationPanel === 'blacklist') {
      renderBlacklistModeration();
      return;
    }

    els.moderationGrid.innerHTML = state.moderationSettings.map((setting) => `
      <article class="moderation-card ${setting.enabled ? 'enabled' : ''}" data-moderation-id="${escapeHtml(setting.id)}">
        <div class="moderation-card-body">
          <span class="moderation-icon">${escapeHtml(setting.icon || '!')}</span>
          <div>
            <h2>${escapeHtml(setting.title)}</h2>
            <p>${escapeHtml(setting.description)}</p>
          </div>
        </div>
        <div class="moderation-card-footer">
          <label class="moderation-toggle">
            <input type="checkbox" data-moderation-action="toggle" ${setting.enabled ? 'checked' : ''} />
            <span>${setting.enabled ? 'Enabled' : 'Disabled'}</span>
          </label>
          <button class="icon-button" type="button" data-moderation-action="details" aria-label="Configurar ${escapeHtml(setting.title)}">⚙</button>
        </div>
        <div class="moderation-details" hidden>
          ${renderModerationDetails(setting)}
        </div>
      </article>
    `).join('');
    enhanceSelects(els.moderationGrid);
  }

  function getBlacklistSetting() {
    return state.moderationSettings.find((item) => item.id === 'blacklist');
  }

  function getBlacklistRules(setting) {
    const rules = Array.isArray(setting?.settings?.rules) ? setting.settings.rules : [];
    if (rules.length) return rules;
    return (Array.isArray(setting?.settings?.words) ? setting.settings.words : [])
      .map((word, index) => ({
        id: `legacy_${index}`,
        phrase: word,
        action: setting.action || 'timeout',
        timeoutMinutes: Math.max(1, Math.round(Number(setting.timeoutSeconds || 60) / 60)),
      }));
  }

  function renderBlacklistModeration() {
    const setting = getBlacklistSetting();
    if (!setting) {
      els.moderationGrid.innerHTML = '<div class="nightbot-table-empty">No encontre la regla de blacklist.</div>';
      return;
    }

    const rules = getBlacklistRules(setting);
    els.moderationGrid.innerHTML = `
      <section class="moderation-subview">
        <button class="panel-back-link" type="button" data-moderation-action="back">‹ Moderacion</button>
        <div class="moderation-subview-head">
          <div>
            <span class="database-kicker">Blacklist</span>
            <h2>Palabras y frases bloqueadas</h2>
            <p>Define que palabras se detectan y que sancion aplica SunriseBOT cuando aparecen en el chat.</p>
          </div>
          <label class="moderation-toggle moderation-subview-toggle">
            <input type="checkbox" data-moderation-action="toggle" ${setting.enabled ? 'checked' : ''} />
            <span>${setting.enabled ? 'Enabled' : 'Disabled'}</span>
          </label>
        </div>

        <form class="blacklist-rule-form" data-moderation-action="add-blacklist-rule">
          <label class="command-form-field">
            <span>Palabra o frase</span>
            <input type="text" data-blacklist-field="phrase" placeholder="Ejemplo: insulto, spam, frase prohibida" autocomplete="off" />
          </label>
          <label class="command-form-field">
            <span>Sancion</span>
            <select class="sunrise-select" data-blacklist-field="action">
              <option value="delete">Borrar mensaje</option>
              <option value="timeout">Timeout</option>
              <option value="ban">Ban permanente</option>
            </select>
          </label>
          <label class="command-form-field is-disabled" data-blacklist-timeout-field>
            <span>Timeout (minutos)</span>
            <input class="sunrise-number" type="number" min="1" max="20160" value="" placeholder="No aplica" data-blacklist-field="timeoutMinutes" disabled />
          </label>
          <button class="button button-primary" type="submit">Agregar regla</button>
        </form>

        <div class="blacklist-table-card">
          <div class="nightbot-table-header blacklist-table-row">
            <span>Palabra/frase</span>
            <span>Sancion</span>
            <span>Timeout</span>
            <span>Acciones</span>
          </div>
          <div class="blacklist-table-body">
            ${rules.length ? rules.map((rule) => renderBlacklistRuleRow(rule)).join('') : '<div class="nightbot-table-empty">Todavia no hay palabras bloqueadas.</div>'}
          </div>
        </div>
      </section>
    `;
    enhanceSelects(els.moderationGrid);
  }

  function renderBlacklistRuleRow(rule) {
    const id = escapeHtml(rule.id || '');
    const action = rule.action || 'timeout';
    const timeoutMinutes = action === 'timeout' ? Math.max(1, Number(rule.timeoutMinutes || 1)) : '';
    return `
      <article class="blacklist-table-row blacklist-rule-row" data-blacklist-rule-id="${id}">
        <input type="text" value="${escapeHtml(rule.phrase || '')}" data-blacklist-rule-field="phrase" aria-label="Palabra bloqueada" />
        <select class="sunrise-select" data-blacklist-rule-field="action" aria-label="Sancion">
          <option value="delete" ${action === 'delete' ? 'selected' : ''}>Borrar mensaje</option>
          <option value="timeout" ${action === 'timeout' ? 'selected' : ''}>Timeout</option>
          <option value="ban" ${action === 'ban' ? 'selected' : ''}>Ban permanente</option>
        </select>
        <input class="sunrise-number" type="number" min="1" max="20160" value="${timeoutMinutes}" placeholder="No aplica" data-blacklist-rule-field="timeoutMinutes" aria-label="Minutos de timeout" ${action === 'ban' || action === 'delete' ? 'disabled' : ''} />
        <button class="icon-button danger" type="button" data-moderation-action="delete-blacklist-rule" aria-label="Eliminar regla">&#128465;</button>
      </article>
    `;
  }

  function setBlacklistRules(setting, rules) {
    setting.settings = setting.settings || {};
    setting.settings.rules = rules
      .map((rule) => ({
        id: rule.id || `rule_${Date.now()}_${Math.random().toString(16).slice(2)}`,
        phrase: String(rule.phrase || '').trim(),
        action: ['delete', 'timeout', 'ban'].includes(rule.action) ? rule.action : 'timeout',
        timeoutMinutes: rule.action === 'timeout' ? Math.max(1, Math.min(20160, Math.round(Number(rule.timeoutMinutes || 1)))) : 0,
      }))
      .filter((rule) => rule.phrase);
    setting.settings.words = setting.settings.rules.map((rule) => rule.phrase);
  }

  function renderModerationDetails(setting) {
    const actionSettings = renderModerationActionSettings(setting);
    if (setting.id === 'blacklist') {
      return `
        ${actionSettings}
        <label class="command-form-field">
          <span>Palabras/frases bloqueadas</span>
          <textarea rows="3" data-moderation-field="words" placeholder="spam, insulto, frase prohibida">${escapeHtml((setting.settings?.words || []).join(', '))}</textarea>
          <small>Separa por comas.</small>
        </label>
      `;
    }
    if (setting.id === 'links') {
      return `
        ${actionSettings}
        <label class="command-form-field">
          <span>Dominios permitidos</span>
          <textarea rows="3" data-moderation-field="allowlist">${escapeHtml((setting.settings?.allowlist || []).join(', '))}</textarea>
          <small>Todo link fuera de esta lista sera marcado.</small>
        </label>
      `;
    }
    if (setting.id === 'excess-caps') {
      return `
        ${actionSettings}
        <label class="command-form-field">
          <span>Porcentaje maximo de mayusculas</span>
          <input type="number" min="40" max="100" data-moderation-field="percent" value="${Number(setting.settings?.percent || 70)}" />
        </label>
      `;
    }
    if (setting.id === 'excess-emotes') {
      return `
        ${actionSettings}
        <label class="command-form-field">
          <span>Maximo de emotes por mensaje</span>
          <input type="number" min="1" max="50" data-moderation-field="maxEmotes" value="${Number(setting.settings?.maxEmotes || 8)}" />
        </label>
      `;
    }
    if (setting.id === 'excess-symbols') {
      return `
        ${actionSettings}
        <label class="command-form-field">
          <span>Maximo de simbolos por mensaje</span>
          <input type="number" min="3" max="80" data-moderation-field="maxSymbols" value="${Number(setting.settings?.maxSymbols || 12)}" />
        </label>
      `;
    }
    if (setting.id === 'repetitions') {
      return `
        ${actionSettings}
        <label class="command-form-field">
          <span>Maximo de repeticiones de una palabra</span>
          <input type="number" min="2" max="20" data-moderation-field="maxRepeatedWord" value="${Number(setting.settings?.maxRepeatedWord || 4)}" />
        </label>
      `;
    }
    return actionSettings;
  }

  function renderModerationActionSettings(setting) {
    const action = ['warn', 'delete', 'timeout', 'ban'].includes(setting.action) ? setting.action : 'warn';
    const timeoutMinutes = Math.max(1, Math.round(Number(setting.timeoutSeconds || 60) / 60));
    const timeoutDisabled = action !== 'timeout';
    return `
      <div class="moderation-action-panel">
        <label class="command-form-field">
          <span>Sancion</span>
          <select class="sunrise-select" data-moderation-action-field="action" aria-label="Sancion para ${escapeHtml(setting.title)}">
            <option value="warn" ${action === 'warn' ? 'selected' : ''}>Solo avisar</option>
            <option value="delete" ${action === 'delete' ? 'selected' : ''}>Borrar mensaje</option>
            <option value="timeout" ${action === 'timeout' ? 'selected' : ''}>Timeout</option>
            <option value="ban" ${action === 'ban' ? 'selected' : ''}>Ban permanente</option>
          </select>
        </label>
        <label class="command-form-field ${timeoutDisabled ? 'is-disabled' : ''}" data-moderation-timeout-field>
          <span>Timeout (minutos)</span>
          <input class="sunrise-number" type="number" min="1" max="20160" value="${action === 'timeout' ? timeoutMinutes : ''}" placeholder="${action === 'timeout' ? '5' : 'No aplica'}" data-moderation-action-field="timeoutMinutes" ${timeoutDisabled ? 'disabled' : ''} />
        </label>
      </div>
    `;
  }

  function renderLogs() {
    const query = normalize(els.logsSearch.value);
    const logs = state.logs
      .filter((log) => !query || [log.type, log.message, log.channelLogin].map(normalize).some((value) => value.includes(query)))
      .slice(0, 80);

    if (!logs.length) {
      els.logsList.innerHTML = '<div class="nightbot-table-empty">No hay actividad para mostrar.</div>';
      return;
    }

    els.logsList.innerHTML = logs.map((log) => `
      <article class="log-item log-${escapeHtml(log.type || 'info')}">
        <span>${escapeHtml(log.type || 'info')}</span>
        <strong>${escapeHtml(log.message || 'Evento sin detalle')}</strong>
        <small>${formatDate(log.createdAt)}${log.channelLogin ? ` · @${escapeHtml(log.channelLogin)}` : ''}</small>
      </article>
    `).join('');
  }

  async function handleCreateGiveaway(event) {
    event.preventDefault();
    const keyword = els.giveawayKeyword.value.trim();
    setFieldError(els.giveawayKeyword, !keyword);
    if (!keyword) return;

    setButtonBusy(els.giveawayCreateButton, true, 'Iniciando...');
    try {
      const giveaway = await requestJson('/api/giveaways', {
        method: 'POST',
        body: {
          keyword,
          subscribersWeight: Number(els.giveawaySubsWeight.value || 1),
          moderatorsWeight: Number(els.giveawayModsWeight.value || 1),
          vipsWeight: Number(els.giveawayVipsWeight.value || 1),
        },
      });
      state.giveaways = [giveaway, ...state.giveaways.filter((item) => item.status !== 'active')];
      els.giveawayForm.reset();
      syncGiveawaySliders();
      renderGiveaways();
    } catch (error) {
      console.error(error);
      await notify('No pude iniciar el sorteo. Revisemos la palabra clave.', 'Sorteo no iniciado');
    } finally {
      setButtonBusy(els.giveawayCreateButton, false, 'Iniciar sorteo');
    }
  }

  async function handleGiveawayAction(event) {
    const button = event.target.closest('[data-giveaway-action]');
    if (!button) return;

    const giveawayId = button.dataset.giveawayId;
    const action = button.dataset.giveawayAction;
    if (!giveawayId || !action) return;

    if (action === 'cancel' && !(await confirmAction('Cancelar este sorteo?', 'Cancelar sorteo'))) return;
    if (action === 'draw' && !(await confirmAction('Elegir ganador ahora?', 'Elegir ganador'))) return;

    setButtonBusy(button, true, action === 'draw' ? 'Sorteando...' : 'Cancelando...');
    try {
      const updated = await requestJson(`/api/giveaways/${encodeURIComponent(giveawayId)}/${action}`, {
        method: 'POST',
      });
      state.giveaways = state.giveaways.map((item) => item.id === updated.id ? updated : item);
      if (action === 'draw' && updated.winner?.login) {
        await notify(`Ganador: @${updated.winner.login}`, 'Sorteo finalizado');
      }
      renderGiveaways();
    } catch (error) {
      console.error(error);
      await notify(action === 'draw' ? 'No hay participantes todavia.' : 'No pude cancelar el sorteo.', 'Giveaways');
    } finally {
      setButtonBusy(button, false, action === 'draw' ? 'Elegir ganador' : 'Cancelar');
    }
  }

  function renderDatabases() {
    renderDatabaseSummary();

    if (!state.databases.length) {
      state.activeDatabaseId = null;
      els.databaseBoard.hidden = true;
      return;
    }

    if (!state.databases.some((database) => database.id === state.activeDatabaseId)) {
      state.activeDatabaseId = state.databases[0].id;
    }

    els.databaseBoard.hidden = false;

    const active = getActiveDatabase();
    if (!active) return;

    els.databaseActiveName.textContent = active.name;
    els.databaseActiveDescription.textContent = active.description || 'Sin descripcion todavia.';
    renderDatabaseRowForm(active);
    renderDatabaseTable(active);
  }

  function renderDatabaseSummary() {
    if (!els.databaseSummary) return;

    if (!state.databases.length) {
      els.databaseSummary.innerHTML = `
        <div class="database-table-empty">
          Crea tu primera base a la izquierda y aparecera aca como una lista administrable.
        </div>
      `;
      return;
    }

    els.databaseSummary.innerHTML = `
      <div class="database-summary-head">
        <div>
          <span class="database-kicker">Bases creadas</span>
          <h2>Lista de bases del canal</h2>
        </div>
        <small>${state.databases.length} ${state.databases.length === 1 ? 'base' : 'bases'} disponibles</small>
      </div>
      <div class="database-summary-table">
        <div class="database-summary-row database-summary-row-head">
          <span>Nombre</span>
          <span>Entradas</span>
          <span>Variables</span>
          <span>Tamano</span>
          <span>Acciones</span>
        </div>
        ${state.databases.map((database) => renderDatabaseSummaryRow(database)).join('')}
      </div>
    `;
  }

  function renderDatabaseSummaryRow(database) {
    const isActive = database.id === state.activeDatabaseId;
    const rows = Array.isArray(database.rows) ? database.rows.length : 0;
    const fields = Array.isArray(database.fields) ? database.fields.length : 0;
    return `
      <article class="database-summary-row ${isActive ? 'active' : ''}" data-database-id="${escapeHtml(database.id)}">
        <button class="database-summary-name" type="button" data-database-action="select" data-database-id="${escapeHtml(database.id)}">
          <strong>${escapeHtml(database.name)}</strong>
          <small>${escapeHtml(database.description || 'Sin descripcion')}</small>
        </button>
        <span>${rows.toLocaleString('es-AR')}</span>
        <span>${fields.toLocaleString('es-AR')}</span>
        <span>${formatBytes(getDatabaseSize(database))}</span>
        <span class="row-actions">
          <button class="icon-button" type="button" data-database-action="edit" data-database-id="${escapeHtml(database.id)}" aria-label="Modificar base ${escapeHtml(database.name)}">&#9998;</button>
          <button class="icon-button" type="button" data-database-action="delete" data-database-id="${escapeHtml(database.id)}" aria-label="Eliminar base ${escapeHtml(database.name)}">&#128465;</button>
        </span>
      </article>
    `;
  }

  function renderCommandDatabaseOptions(selectedId = els.commandDatabaseSelect.value) {
    const options = [
      '<option value="">Sin base de datos</option>',
      ...state.databases.map((database) => (
        `<option value="${escapeHtml(database.id)}">${escapeHtml(database.name)}</option>`
      )),
      '<option value="__new">Crear base nueva...</option>',
    ];

    els.commandDatabaseSelect.innerHTML = options.join('');

    if (selectedId && (selectedId === '__new' || state.databases.some((database) => database.id === selectedId))) {
      els.commandDatabaseSelect.value = selectedId;
    }

    renderCommandDatabaseHelper();
    enhanceSelects();
  }

  function renderCommandDatabaseHelper() {
    const value = els.commandDatabaseSelect.value;
    const creatingNew = value === '__new';
    els.commandDatabaseCreate.hidden = !creatingNew;

    if (creatingNew) {
      els.commandDatabaseHelp.hidden = false;
      els.commandDatabaseHelp.textContent = 'SunriseBOT creara esta base primero y luego dejara el comando enlazado a ella.';
      return;
    }

    const database = state.databases.find((item) => item.id === value);
    if (!database) {
      els.commandDatabaseHelp.hidden = true;
      els.commandDatabaseHelp.textContent = '';
      return;
    }

    const fields = (database.fields || []).map((field) => `{db.${field.name}}`).join(', ');
    els.commandDatabaseHelp.hidden = false;
    els.commandDatabaseHelp.textContent = fields
      ? `Esta base puede entregar un dato aleatorio. Puedes usar en Response: ${fields}.`
      : 'Esta base esta enlazada, pero aun no tiene campos configurados.';
  }

  function renderCommandApiOptions(selectedId = els.commandApiSelect.value) {
    const options = [
      '<option value="">Sin API externa</option>',
      ...state.apiIntegrations.map((api) => (
        `<option value="${escapeHtml(api.id)}">${escapeHtml(api.name)}</option>`
      )),
    ];

    els.commandApiSelect.innerHTML = options.join('');

    if (selectedId && state.apiIntegrations.some((api) => api.id === selectedId)) {
      els.commandApiSelect.value = selectedId;
    }

    renderCommandApiHelper();
    enhanceSelects();
  }

  function renderCommandApiHelper() {
    const api = state.apiIntegrations.find((item) => item.id === els.commandApiSelect.value);
    if (!api) {
      els.commandApiHelp.hidden = true;
      els.commandApiHelp.textContent = '';
      return;
    }

    els.commandApiHelp.hidden = false;
    els.commandApiHelp.textContent = `${api.provider || 'API externa'} lista para usar. URL base: ${api.baseUrl || 'sin URL configurada'}.`;
  }

  function renderApiIntegrations() {
    if (!els.apiList) return;

    if (!state.apiIntegrations.length) {
      els.apiList.innerHTML = '<div class="nightbot-table-empty">Todavia no hay APIs guardadas. Crea una a la izquierda para usarla despues en comandos.</div>';
      return;
    }

    els.apiList.innerHTML = state.apiIntegrations.map((api) => `
      <article class="api-card">
        <div>
          <span class="database-kicker">${escapeHtml(api.provider || 'API')}</span>
          <h3>${escapeHtml(api.name)}</h3>
          <p>${escapeHtml(api.notes || 'Sin notas de uso todavia.')}</p>
        </div>
        <div class="api-card-meta">
          <span>${escapeHtml(api.baseUrl || 'Sin URL')}</span>
          <small>${api.hasSecret ? 'Token guardado' : 'Sin token'}</small>
        </div>
        <button class="icon-button" type="button" data-api-action="delete" data-api-id="${escapeHtml(api.id)}" aria-label="Eliminar API ${escapeHtml(api.name)}">&#128465;</button>
      </article>
    `).join('');
  }

  async function handleCreateApiIntegration(event) {
    event.preventDefault();
    const name = els.apiName.value.trim();
    const provider = els.apiProvider.value.trim();
    const baseUrl = els.apiBaseUrl.value.trim();
    const authHeader = els.apiAuthHeader.value.trim();
    const secret = els.apiSecret.value.trim();
    const notes = els.apiNotes.value.trim();

    setFieldError(els.apiName, !name);
    setFieldError(els.apiBaseUrl, !baseUrl);
    if (!name || !baseUrl) return;

    setButtonBusy(els.apiCreateButton, true, 'Guardando...');

    try {
      const api = await requestJson('/api/integrations/apis', {
        method: 'POST',
        body: { name, provider, baseUrl, authHeader, secret, notes },
      });
      state.apiIntegrations.unshift(api);
      els.apiForm.reset();
      renderApiIntegrations();
      renderCommandApiOptions();
    } catch (error) {
      console.error(error);
      await notify('No pude guardar esa API. Revisa que la URL sea valida.', 'API no guardada');
    } finally {
      setButtonBusy(els.apiCreateButton, false, 'Guardar API');
    }
  }

  async function handleApiIntegrationClick(event) {
    const button = event.target.closest('[data-api-action="delete"]');
    if (!button) return;

    const api = state.apiIntegrations.find((item) => item.id === button.dataset.apiId);
    if (!api) return;

    const confirmed = await confirmAction(`Eliminar la API "${api.name}"?`, 'Eliminar API');
    if (!confirmed) return;

    const idleLabel = button.textContent || 'OK';
    setButtonBusy(button, true, '...');
    try {
      await requestJson(`/api/integrations/apis/${encodeURIComponent(api.id)}`, { method: 'DELETE' });
      state.apiIntegrations = state.apiIntegrations.filter((item) => item.id !== api.id);
      renderApiIntegrations();
      renderCommandApiOptions();
    } catch (error) {
      console.error(error);
      await notify('No pude eliminar esa API.', 'API no eliminada');
    }
  }

  function syncBingoHelp() {
    const size = Math.max(3, Math.min(6, Number(els.bingoSize.value || 5)));
    const total = size * size;
    els.bingoItemsHelp.textContent = `Para ${size}x${size} necesitas ${total} lineas. Si faltan, SunriseBOT completa las casillas vacias.`;
  }

  function getBingoOverlayUrl(bingo) {
    return `${window.location.origin}/widgets/bingo/${encodeURIComponent(bingo.id)}`;
  }

  function getGoalOverlayUrl(goal) {
    return `${window.location.origin}/widgets/goal/${encodeURIComponent(goal.id)}`;
  }

  function getTelestratorOverlayUrl(telestrator) {
    return `${window.location.origin}/widgets/telestrator/${encodeURIComponent(telestrator.id)}/${encodeURIComponent(telestrator.token || '')}`;
  }

  function getTelestratorControlUrl(telestrator) {
    return `${window.location.origin}/telestrator/${encodeURIComponent(telestrator.id)}`;
  }

  function handleIntegrationsHubClick(event) {
    const card = event.target.closest('[data-integration-section]');
    if (!card) return;

    if (card.dataset.integrationSection === 'apis') {
      showApisDetail();
    }
  }

  function showApisDetail() {
    els.integrationsHub.hidden = true;
    els.apisDetail.hidden = false;
    renderApiIntegrations();
  }

  function showIntegrationsHub() {
    els.apisDetail.hidden = true;
    els.integrationsHub.hidden = false;
  }

  function handleWidgetHubClick(event) {
    const card = event.target.closest('[data-widget-type]');
    if (!card) return;

    if (card.dataset.widgetType === 'bingo') {
      showBingoWidget();
    }

    if (card.dataset.widgetType === 'goal') {
      showGoalWidget();
    }

    if (card.dataset.widgetType === 'telestrator') {
      showTelestratorWidget();
    }
  }

  function showBingoWidget() {
    els.widgetHub.hidden = true;
    els.bingoWidgetDetail.hidden = false;
    els.goalWidgetDetail.hidden = true;
    els.telestratorWidgetDetail.hidden = true;
    renderBingos();
  }

  function showGoalWidget() {
    els.widgetHub.hidden = true;
    els.bingoWidgetDetail.hidden = true;
    els.goalWidgetDetail.hidden = false;
    els.telestratorWidgetDetail.hidden = true;
    renderGoals();
  }

  function showTelestratorWidget() {
    els.widgetHub.hidden = true;
    els.bingoWidgetDetail.hidden = true;
    els.goalWidgetDetail.hidden = true;
    els.telestratorWidgetDetail.hidden = false;
    renderTelestrators();
  }

  function showWidgetHub() {
    els.bingoWidgetDetail.hidden = true;
    els.goalWidgetDetail.hidden = true;
    els.telestratorWidgetDetail.hidden = true;
    els.widgetHub.hidden = false;
  }

  function renderBingos() {
    if (!els.bingoList) return;
    syncBingoHelp();

    const bingos = state.widgets
      .filter((widget) => widget.type === 'bingo')
      .sort((left, right) => new Date(right.createdAt || 0).getTime() - new Date(left.createdAt || 0).getTime());

    if (!bingos.length) {
      els.bingoList.innerHTML = '<div class="nightbot-table-empty">Todavia no hay bingos creados. Crea uno a la izquierda y pega su URL en OBS.</div>';
      return;
    }

    els.bingoList.innerHTML = bingos.map((bingo) => {
      const cells = Array.isArray(bingo.cells) ? bingo.cells : [];
      const marked = cells.filter((cell) => cell.marked).length;
      const overlayUrl = getBingoOverlayUrl(bingo);
      return `
        <article class="widget-card" data-bingo-id="${escapeHtml(bingo.id)}">
          <div>
            <span class="database-kicker">${bingo.active ? 'Activo' : 'Pausado'}</span>
            <h3>${escapeHtml(bingo.title || 'Bingo sin nombre')}</h3>
            <p>${Number(bingo.size || 5)}x${Number(bingo.size || 5)} · ${marked}/${cells.length} casillas marcadas</p>
            <input class="widget-url" type="text" value="${escapeHtml(overlayUrl)}" readonly aria-label="URL del overlay" />
          </div>
          <div class="widget-actions">
            <button class="button button-secondary" type="button" data-bingo-action="open">Abrir overlay</button>
            <button class="button button-secondary" type="button" data-bingo-action="copy">Copiar URL</button>
            <button class="button button-secondary" type="button" data-bingo-action="toggle">${bingo.active ? 'Pausar' : 'Activar'}</button>
            <button class="button button-secondary" type="button" data-bingo-action="reset">Limpiar X</button>
            <button class="icon-button danger" type="button" data-bingo-action="delete" aria-label="Eliminar bingo">&#128465;</button>
          </div>
        </article>
      `;
    }).join('');
  }

  async function handleCreateBingo(event) {
    event.preventDefault();
    const title = els.bingoTitle.value.trim() || 'Bingo del stream';
    const size = Math.max(3, Math.min(6, Number(els.bingoSize.value || 5)));
    const items = els.bingoItems.value
      .split(/\r?\n/)
      .map((item) => item.trim())
      .filter(Boolean);

    setFieldError(els.bingoTitle, !title);
    if (!title) return;

    setButtonBusy(els.bingoCreateButton, true, 'Generando...');
    try {
      const bingo = await requestJson('/api/widgets/bingos', {
        method: 'POST',
        body: { title, size, items },
      });
      state.widgets.unshift(bingo);
      els.bingoForm.reset();
      els.bingoSize.value = String(size);
      renderBingos();
      window.open(getBingoOverlayUrl(bingo), '_blank', 'noopener,noreferrer');
    } catch (error) {
      console.error(error);
      await notify('No pude crear el bingo. Revisa el nombre y vuelve a intentar.', 'Bingo no creado');
    } finally {
      setButtonBusy(els.bingoCreateButton, false, 'Generar bingo');
    }
  }

  async function handleBingoAction(event) {
    const button = event.target.closest('[data-bingo-action]');
    if (!button) return;
    const card = button.closest('[data-bingo-id]');
    const bingo = state.widgets.find((item) => item.id === card?.dataset.bingoId);
    if (!bingo) return;

    const action = button.dataset.bingoAction;
    if (action === 'open') {
      window.open(getBingoOverlayUrl(bingo), '_blank', 'noopener,noreferrer');
      return;
    }
    if (action === 'copy') {
      await navigator.clipboard.writeText(getBingoOverlayUrl(bingo));
      await notify('URL copiada. Pegala en OBS como Browser Source.', 'Overlay listo');
      return;
    }
    if (action === 'delete') {
      const confirmed = await confirmAction(`Eliminar el bingo "${bingo.title}"?`, 'Eliminar bingo');
      if (!confirmed) return;
    }

    const idleLabel = button.textContent || 'OK';
    setButtonBusy(button, true, '...');
    try {
      const updated = action === 'delete'
        ? await requestJson(`/api/widgets/bingos/${encodeURIComponent(bingo.id)}`, { method: 'DELETE' })
        : await requestJson(`/api/widgets/bingos/${encodeURIComponent(bingo.id)}/${action}`, { method: 'POST' });
      if (action === 'delete') {
        state.widgets = state.widgets.filter((item) => item.id !== bingo.id);
      } else {
        state.widgets = state.widgets.map((item) => item.id === updated.id ? updated : item);
      }
      renderBingos();
    } catch (error) {
      console.error(error);
      await notify('No pude aplicar esa accion sobre el bingo.', 'Bingo');
    } finally {
      setButtonBusy(button, false, idleLabel);
    }
  }

  function getGoalTypeLabel(type) {
    const labels = {
      followers: 'Follower goal',
      subs: 'Sub goal',
      bits: 'Bits goal',
      donations: 'Donation goal',
      custom: 'Custom goal',
    };
    return labels[type] || 'Custom goal';
  }

  function renderGoals() {
    if (!els.goalList) return;

    const goals = state.widgets
      .filter((widget) => widget.type === 'goal')
      .sort((left, right) => new Date(right.createdAt || 0).getTime() - new Date(left.createdAt || 0).getTime());

    if (!goals.length) {
      els.goalList.innerHTML = '<div class="nightbot-table-empty">Todavia no hay goals creados. Crea uno a la izquierda y pega su URL en OBS.</div>';
      return;
    }

    els.goalList.innerHTML = goals.map((goal) => {
      const current = Number(goal.current || 0);
      const target = Math.max(1, Number(goal.target || 1));
      const progress = Math.min(100, Math.round((current / target) * 100));
      const overlayUrl = getGoalOverlayUrl(goal);
      return `
        <article class="widget-card" data-goal-id="${escapeHtml(goal.id)}">
          <div>
            <span class="database-kicker">${escapeHtml(getGoalTypeLabel(goal.goalType))}</span>
            <h3>${escapeHtml(goal.title || 'Goal sin nombre')}</h3>
            <p>${current}/${target} · ${progress}% · ${escapeHtml(goal.style?.font || 'Manrope')}</p>
            <input class="widget-url" type="text" value="${escapeHtml(overlayUrl)}" readonly aria-label="URL del overlay" />
          </div>
          <div class="widget-actions">
            <button class="button button-secondary" type="button" data-goal-action="open">Abrir overlay</button>
            <button class="button button-secondary" type="button" data-goal-action="copy">Copiar URL</button>
            <button class="icon-button danger" type="button" data-goal-action="delete" aria-label="Eliminar goal">&#128465;</button>
          </div>
        </article>
      `;
    }).join('');
  }

  async function handleCreateGoal(event) {
    event.preventDefault();

    const title = els.goalTitle.value.trim() || getGoalTypeLabel(els.goalType.value);
    const current = Math.max(0, Number(els.goalCurrent.value || 0));
    const target = Math.max(1, Number(els.goalTarget.value || 1));
    const goalUsesGradient = els.goalBackgroundMode.value === 'gradient';
    const gradientColorCount = Number(els.goalGradientColorCount.value || 2) === 3 ? 3 : 2;

    setFieldError(els.goalTitle, !title);
    setFieldError(els.goalTarget, !target);
    if (!title || !target) return;

    setButtonBusy(els.goalCreateButton, true, 'Generando...');
    try {
      const goal = await requestJson('/api/widgets/goals', {
        method: 'POST',
        body: {
          goalType: els.goalType.value,
          title,
          current,
          target,
          caption: els.goalCaption.value.trim(),
          style: {
            accent: els.goalAccent.value,
            backgroundMode: els.goalBackgroundMode.value,
            gradientColorCount,
            background: goalUsesGradient ? els.goalGradientColor1.value : els.goalBackground.value,
            background2: els.goalBackground2.value,
            background3: gradientColorCount === 3 ? els.goalGradientColor3.value : '',
            gradientDirection: els.goalGradientDirection.value,
            textColor: els.goalTextColor.value,
            font: els.goalFont.value,
            size: els.goalSize.value,
          },
        },
      });
      state.widgets.unshift(goal);
      els.goalForm.reset();
      els.goalAccent.value = '#ffa43d';
      els.goalBackgroundMode.value = 'solid';
      els.goalBackground.value = '#101820';
      els.goalGradientColorCount.value = '2';
      els.goalGradientColor1.value = '#101820';
      els.goalBackground2.value = '#2d3642';
      els.goalGradientColor3.value = '#243241';
      els.goalGradientDirection.value = 'horizontal';
      els.goalTextColor.value = '#f4efe8';
      els.goalTarget.value = '100';
      syncGoalBackgroundControls();
      renderGoals();
      window.open(getGoalOverlayUrl(goal), '_blank', 'noopener,noreferrer');
    } catch (error) {
      console.error(error);
      await notify('No pude crear el goal. Revisa los valores y vuelve a intentar.', 'Goal no creado');
    } finally {
      setButtonBusy(els.goalCreateButton, false, 'Generar goal');
    }
  }

  function syncGoalBackgroundControls() {
    const gradientEnabled = els.goalBackgroundMode.value === 'gradient';
    const colorCount = Number(els.goalGradientColorCount.value || 2) === 3 ? 3 : 2;
    const direction = els.goalGradientDirection.value || 'horizontal';
    const labels = {
      horizontal: colorCount === 3 ? ['Izquierda', 'Centro', 'Derecha'] : ['Izquierda', 'Derecha'],
      vertical: colorCount === 3 ? ['Arriba', 'Centro', 'Abajo'] : ['Arriba', 'Abajo'],
      center: colorCount === 3 ? ['Centro', 'Transicion', 'Exterior'] : ['Centro', 'Exterior'],
    };
    const activeLabels = labels[direction] || labels.horizontal;

    els.goalGradientPanel.hidden = !gradientEnabled;
    els.goalSolidBackgroundField.hidden = gradientEnabled;
    els.goalGradientColor3Field.hidden = !(gradientEnabled && colorCount === 3);
    els.goalGradientColor1Label.textContent = activeLabels[0];
    els.goalGradientColor2Label.textContent = colorCount === 3 ? activeLabels[2] : activeLabels[1];
    els.goalGradientColor3Label.textContent = activeLabels[1] || 'Centro';
  }

  async function handleGoalAction(event) {
    const button = event.target.closest('[data-goal-action]');
    if (!button) return;
    const card = button.closest('[data-goal-id]');
    const goal = state.widgets.find((item) => item.id === card?.dataset.goalId);
    if (!goal) return;

    const action = button.dataset.goalAction;
    if (action === 'open') {
      window.open(getGoalOverlayUrl(goal), '_blank', 'noopener,noreferrer');
      return;
    }
    if (action === 'copy') {
      await navigator.clipboard.writeText(getGoalOverlayUrl(goal));
      await notify('URL copiada. Pegala en OBS como Browser Source.', 'Overlay listo');
      return;
    }
    if (action === 'delete') {
      const confirmed = await confirmAction(`Eliminar el goal "${goal.title}"?`, 'Eliminar goal');
      if (!confirmed) return;
    }

    const idleLabel = button.textContent || 'OK';
    setButtonBusy(button, true, '...');
    try {
      await requestJson(`/api/widgets/goals/${encodeURIComponent(goal.id)}`, { method: 'DELETE' });
      state.widgets = state.widgets.filter((item) => item.id !== goal.id);
      renderGoals();
    } catch (error) {
      console.error(error);
      await notify('No pude eliminar ese goal.', 'Goal');
    } finally {
      setButtonBusy(button, false, idleLabel);
    }
  }

  function renderTelestrators() {
    if (!els.telestratorList) return;

    const telestrators = state.widgets
      .filter((widget) => widget.type === 'telestrator')
      .sort((left, right) => new Date(right.createdAt || 0).getTime() - new Date(left.createdAt || 0).getTime());

    if (!telestrators.length) {
      els.telestratorList.innerHTML = '<div class="nightbot-table-empty">Todavia no hay telestrators creados. Crea uno a la izquierda y pega su URL en OBS.</div>';
      return;
    }

    els.telestratorList.innerHTML = telestrators.map((telestrator) => {
      const assets = Array.isArray(telestrator.assets) ? telestrator.assets.length : 0;
      const sounds = Array.isArray(telestrator.sounds) ? telestrator.sounds.filter((sound) => sound?.url).length : 0;
      const overlayUrl = getTelestratorOverlayUrl(telestrator);
      const controlUrl = getTelestratorControlUrl(telestrator);
      const width = Number(telestrator.safeZone?.width || 1280);
      const height = Number(telestrator.safeZone?.height || 720);
      return `
        <article class="widget-card" data-telestrator-id="${escapeHtml(telestrator.id)}">
          <div>
            <span class="database-kicker">${telestrator.active ? 'Control activo' : 'Pausado'}</span>
            <h3>${escapeHtml(telestrator.title || 'Telestrator sin nombre')}</h3>
            <p>${width}x${height} · ${assets} assets · ${sounds}/10 sonidos</p>
            <label class="widget-url-row">
              <small>URL OBS</small>
              <input class="widget-url" type="text" value="${escapeHtml(overlayUrl)}" readonly aria-label="URL del overlay" />
            </label>
            <label class="widget-url-row">
              <small>Panel privado</small>
              <input class="widget-url" type="text" value="${escapeHtml(controlUrl)}" readonly aria-label="URL del panel privado" />
            </label>
          </div>
          <div class="widget-actions">
            <button class="button button-secondary" type="button" data-telestrator-action="open-control">Abrir control</button>
            <button class="button button-secondary" type="button" data-telestrator-action="open-overlay">Abrir OBS</button>
            <button class="button button-secondary" type="button" data-telestrator-action="copy-control">Copiar control</button>
            <button class="button button-secondary" type="button" data-telestrator-action="copy-overlay">Copiar OBS</button>
            <button class="icon-button danger" type="button" data-telestrator-action="delete" aria-label="Eliminar telestrator">&#128465;</button>
          </div>
        </article>
      `;
    }).join('');
  }

  async function handleCreateTelestrator(event) {
    event.preventDefault();
    const title = els.telestratorTitle.value.trim() || 'Telestrator del stream';
    const width = Math.max(320, Math.min(1920, Number(els.telestratorWidth.value || 1280)));
    const height = Math.max(180, Math.min(1080, Number(els.telestratorHeight.value || 720)));

    setFieldError(els.telestratorTitle, !title);
    if (!title) return;

    setButtonBusy(els.telestratorCreateButton, true, 'Generando...');
    try {
      const telestrator = await requestJson('/api/widgets/telestrators', {
        method: 'POST',
        body: {
          title,
          safeZone: { width, height },
        },
      });
      state.widgets.unshift(telestrator);
      els.telestratorForm.reset();
      els.telestratorWidth.value = String(width);
      els.telestratorHeight.value = String(height);
      renderTelestrators();
      window.open(getTelestratorControlUrl(telestrator), '_blank', 'noopener,noreferrer');
    } catch (error) {
      console.error(error);
      await notify('No pude crear el telestrator. Revisa el nombre y vuelve a intentar.', 'Telestrator no creado');
    } finally {
      setButtonBusy(els.telestratorCreateButton, false, 'Generar telestrator');
    }
  }

  async function handleTelestratorAction(event) {
    const button = event.target.closest('[data-telestrator-action]');
    if (!button) return;
    const card = button.closest('[data-telestrator-id]');
    const telestrator = state.widgets.find((item) => item.id === card?.dataset.telestratorId);
    if (!telestrator) return;

    const action = button.dataset.telestratorAction;
    if (action === 'open-control') {
      window.open(getTelestratorControlUrl(telestrator), '_blank', 'noopener,noreferrer');
      return;
    }
    if (action === 'open-overlay') {
      window.open(getTelestratorOverlayUrl(telestrator), '_blank', 'noopener,noreferrer');
      return;
    }
    if (action === 'copy-control') {
      await navigator.clipboard.writeText(getTelestratorControlUrl(telestrator));
      await notify('URL del panel privado copiada. Compartila solo con mods autorizados.', 'Control listo');
      return;
    }
    if (action === 'copy-overlay') {
      await navigator.clipboard.writeText(getTelestratorOverlayUrl(telestrator));
      await notify('URL OBS copiada. Pegala en OBS como Browser Source.', 'Overlay listo');
      return;
    }
    if (action === 'delete') {
      const confirmed = await confirmAction(`Eliminar el telestrator "${telestrator.title}"?`, 'Eliminar telestrator');
      if (!confirmed) return;
    }

    const idleLabel = button.textContent || 'OK';
    setButtonBusy(button, true, '...');
    try {
      await requestJson(`/api/widgets/telestrators/${encodeURIComponent(telestrator.id)}`, { method: 'DELETE' });
      state.widgets = state.widgets.filter((item) => item.id !== telestrator.id);
      renderTelestrators();
    } catch (error) {
      console.error(error);
      await notify('No pude eliminar ese telestrator.', 'Telestrator');
    } finally {
      setButtonBusy(button, false, idleLabel);
    }
  }

  function renderDatabaseRowForm(database) {
    const fields = Array.isArray(database.fields) ? database.fields : [];
    els.databaseRowForm.innerHTML = `
      <strong>Agregar dato</strong>
      <span>Completa los campos y SunriseBOT lo guarda dentro de esta base.</span>
      <div class="database-row-fields">
        ${fields.map((field) => `
          <label class="command-form-field">
            <span>${escapeHtml(field.name)}</span>
            <input name="${escapeHtml(field.id)}" type="${field.type === 'numero' ? 'number' : 'text'}" placeholder="${escapeHtml(field.name)}" autocomplete="off" />
          </label>
        `).join('')}
      </div>
      <button class="button button-primary" type="submit">Guardar dato</button>
    `;
  }

  function renderDatabaseTable(database) {
    const fields = Array.isArray(database.fields) ? database.fields : [];
    const rows = Array.isArray(database.rows) ? database.rows : [];

    if (!rows.length) {
      els.databaseTable.innerHTML = '<div class="database-table-empty">Esta base todavia no tiene datos.</div>';
      return;
    }

    els.databaseTable.innerHTML = `
      <div class="database-table-head" style="grid-template-columns: repeat(${fields.length}, minmax(150px, 1fr)) 92px;">
        ${fields.map((field) => `<span>${escapeHtml(field.name)}</span>`).join('')}
        <span>Acciones</span>
      </div>
      ${rows.map((row) => `
        <article class="database-table-row" style="grid-template-columns: repeat(${fields.length}, minmax(150px, 1fr)) 92px;">
          ${fields.map((field) => `<span>${escapeHtml(row.values?.[field.id] || '')}</span>`).join('')}
          <span class="row-actions">
            <button class="icon-button" type="button" data-row-action="edit" data-row-id="${escapeHtml(row.id)}" aria-label="Editar dato">&#9998;</button>
            <button class="icon-button" type="button" data-row-action="delete" data-row-id="${escapeHtml(row.id)}" aria-label="Eliminar dato">&#128465;</button>
          </span>
        </article>
      `).join('')}
    `;
  }

  async function handleCreateDatabase(event) {
    event.preventDefault();
    const name = els.databaseName.value.trim();
    const description = els.databaseDescription.value.trim();
    const fields = els.databaseFields.value.split(',').map((field) => field.trim()).filter(Boolean);

    setFieldError(els.databaseName, !name);
    setFieldError(els.databaseFields, !fields.length);
    if (!name || !fields.length) return;

    setButtonBusy(els.databaseCreateButton, true, 'Creando...');

    try {
      const database = await requestJson('/api/databases', {
        method: 'POST',
        body: { name, description, fields },
      });
      state.databases.unshift(database);
      state.activeDatabaseId = database.id;
      els.databaseForm.reset();
      renderDatabases();
      renderCommandDatabaseOptions();
    } catch (error) {
      console.error(error);
      setFieldError(els.databaseName, true);
    } finally {
      setButtonBusy(els.databaseCreateButton, false, 'Crear base');
    }
  }

  async function handleDatabaseSummaryClick(event) {
    const button = event.target.closest('[data-database-action]');
    if (!button) return;

    const database = state.databases.find((item) => item.id === button.dataset.databaseId);
    if (!database) return;

    if (button.dataset.databaseAction === 'select') {
      state.activeDatabaseId = database.id;
      renderDatabases();
      return;
    }

    if (button.dataset.databaseAction === 'edit') {
      await handleEditDatabase(database);
      return;
    }

    if (button.dataset.databaseAction === 'delete') {
      await deleteDatabase(database, button);
    }
  }

  async function handleEditDatabase(database) {
    const nextName = window.prompt('Nuevo nombre de la base:', database.name);
    if (nextName === null) return;
    const nextDescription = window.prompt('Nueva descripcion:', database.description || '');
    if (nextDescription === null) return;
    const currentFields = (database.fields || []).map((field) => field.name).join(', ');
    const nextFields = window.prompt('Campos separados por coma:', currentFields);
    if (nextFields === null) return;

    const fields = nextFields.split(',').map((field) => field.trim()).filter(Boolean);
    if (!nextName.trim() || !fields.length) {
      await notify('La base necesita nombre y al menos un campo.', 'Base incompleta');
      return;
    }

    try {
      const updated = await requestJson(`/api/databases/${encodeURIComponent(database.id)}`, {
        method: 'PUT',
        body: {
          name: nextName.trim(),
          description: nextDescription.trim(),
          fields,
        },
      });
      state.databases = state.databases.map((item) => item.id === database.id ? updated : item);
      state.activeDatabaseId = updated.id;
      renderDatabases();
      renderCommandDatabaseOptions();
    } catch (error) {
      console.error(error);
      await notify('No pude modificar la base. Revisemos los campos.', 'Base no modificada');
    }
  }

  async function handleDeleteDatabase() {
    const database = getActiveDatabase();
    if (!database) return;
    await deleteDatabase(database, els.databaseDeleteButton);
  }

  async function deleteDatabase(database, button) {
    const confirmed = await confirmAction(`Eliminar la base "${database.name}"? Tambien se borran sus datos.`, 'Eliminar base');
    if (!confirmed) return;

    setButtonBusy(button, true, '...');

    try {
      await requestJson(`/api/databases/${encodeURIComponent(database.id)}`, { method: 'DELETE' });
      state.databases = state.databases.filter((item) => item.id !== database.id);
      state.activeDatabaseId = state.databases[0]?.id || null;
      renderDatabases();
      renderCommandDatabaseOptions();
    } catch (error) {
      console.error(error);
      await notify('No pude eliminar la base. Probemos de nuevo.', 'Base no eliminada');
    } finally {
      setButtonBusy(button, false, button === els.databaseDeleteButton ? 'Eliminar base' : '\u{1F5D1}');
    }
  }

  async function handleCreateDatabaseRow(event) {
    event.preventDefault();
    const database = getActiveDatabase();
    if (!database) return;

    const formData = new FormData(els.databaseRowForm);
    const values = {};
    for (const field of database.fields || []) {
      values[field.id] = String(formData.get(field.id) || '').trim();
    }

    try {
      const row = await requestJson(`/api/databases/${encodeURIComponent(database.id)}/rows`, {
        method: 'POST',
        body: { values },
      });
      database.rows = Array.isArray(database.rows) ? database.rows : [];
      database.rows.unshift(row);
      els.databaseRowForm.reset();
      renderDatabases();
    } catch (error) {
      console.error(error);
      await notify('No pude guardar el dato. Revisemos los campos.', 'Dato no guardado');
    }
  }

  async function handleDatabaseTableClick(event) {
    const button = event.target.closest('[data-row-action]');
    if (!button) return;

    const database = getActiveDatabase();
    const rowId = button.dataset.rowId;
    if (!database || !rowId) return;
    const row = (database.rows || []).find((item) => item.id === rowId);
    if (!row) return;

    if (button.dataset.rowAction === 'edit') {
      const values = {};
      for (const field of database.fields || []) {
        const current = row.values?.[field.id] || '';
        const next = window.prompt(`Nuevo valor para ${field.name}:`, current);
        if (next === null) return;
        values[field.id] = next.trim();
      }

      try {
        const updated = await requestJson(`/api/databases/${encodeURIComponent(database.id)}/rows/${encodeURIComponent(rowId)}`, {
          method: 'PUT',
          body: { values },
        });
        database.rows = (database.rows || []).map((item) => item.id === rowId ? updated : item);
        renderDatabases();
      } catch (error) {
        console.error(error);
        await notify('No pude editar el dato.', 'Dato no editado');
      }
      return;
    }

    try {
      await requestJson(`/api/databases/${encodeURIComponent(database.id)}/rows/${encodeURIComponent(rowId)}`, {
        method: 'DELETE',
      });
      database.rows = (database.rows || []).filter((row) => row.id !== rowId);
      renderDatabases();
    } catch (error) {
      console.error(error);
      await notify('No pude eliminar el dato.', 'Dato no eliminado');
    }
  }

  function getActiveDatabase() {
    return state.databases.find((database) => database.id === state.activeDatabaseId) || null;
  }

  function handleLoyaltyHubClick(event) {
    const card = event.target.closest('[data-loyalty-section]');
    if (!card) return;

    if (card.dataset.loyaltySection === 'databases') {
      showDatabasesDetail();
    }
  }

  function showDatabasesDetail() {
    els.loyaltyHub.hidden = true;
    els.databasesDetail.hidden = false;
    renderDatabases();
  }

  function showLoyaltyHub() {
    els.databasesDetail.hidden = true;
    els.loyaltyHub.hidden = false;
  }

  function getBrowserTimezone() {
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Buenos_Aires';
      return Array.from(els.commandTimezone.options).some((option) => option.value === timezone)
        ? timezone
        : 'America/Buenos_Aires';
    } catch {
      return 'America/Buenos_Aires';
    }
  }

  function normalizeCategoryList(value) {
    return String(value || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }

  function getCommandConditionsFromForm() {
    const scheduleEnabled = Boolean(els.scheduleEnabled.checked);
    const categoryEnabled = Boolean(els.categoryEnabled.checked);

    return {
      schedule: {
        enabled: scheduleEnabled,
        timezone: els.commandTimezone.value || getBrowserTimezone(),
        start: els.commandTimeStart.value || '00:00',
        end: els.commandTimeEnd.value || '23:59',
      },
      categories: {
        enabled: categoryEnabled,
        names: normalizeCategoryList(els.commandCategories.value),
      },
    };
  }

  function renderCommandConditionBadges(command) {
    const badges = [];
    const schedule = command.conditions?.schedule;
    const categories = command.conditions?.categories;

    if (schedule?.enabled) {
      badges.push(`Horario ${schedule.start || '00:00'}-${schedule.end || '23:59'} (${schedule.timezone || 'UTC'})`);
    }

    if (categories?.enabled && Array.isArray(categories.names) && categories.names.length) {
      badges.push(`Categorias: ${categories.names.join(', ')}`);
    }

    if (!badges.length) return '';
    return `
      <div class="command-condition-badges">
        ${badges.map((badge) => `<mark class="command-condition-badge">${escapeHtml(badge)}</mark>`).join('')}
      </div>
    `;
  }

  function renderCommandRow(command) {
    const level = command.requiredUserLevel || (command.sourceType === 'external-api' ? 'Moderator' : 'Everyone');
    const levelClass = level === 'Moderator' ? 'is-moderator' : 'is-everyone';
    const message = command.template || command.goal || 'Sin respuesta configurada.';
    const label = command.isInterval ? `Cada ${Number(command.intervalMinutes || 5)} min` : (command.trigger || '!comando');

    return `
      <article class="nightbot-table-row">
        <strong>${escapeHtml(label)}</strong>
        <span>
          ${formatCommandMessage(message)}
          ${renderCommandConditionBadges(command)}
        </span>
        <span><mark class="level-badge ${levelClass}">${level}</mark></span>
        <span class="row-actions">
          <button class="icon-button" type="button" data-command-action="edit" data-command-id="${escapeHtml(command.id)}" aria-label="Editar comando ${escapeHtml(command.trigger || '')}">&#9998;</button>
          <button class="icon-button" type="button" data-command-action="delete" data-command-id="${escapeHtml(command.id)}" aria-label="Borrar comando ${escapeHtml(command.trigger || '')}">&#128465;</button>
        </span>
      </article>
    `;
  }

  function formatCommandMessage(message) {
    return escapeHtml(message).replace(/(![a-z0-9_-]+)/gi, '<mark class="inline-token">$1</mark>');
  }

  async function handleGenerateCommand() {
    const prompt = els.aiPrompt.value.trim();
    if (!prompt) {
      setFieldError(els.aiPrompt, true);
      return;
    }

    setButtonBusy(els.generateButton, true, 'Generando...');

    try {
      const suggestion = await requestJson('/api/commands/generate', {
        method: 'POST',
        body: { prompt },
      });

      els.triggerInput.value = suggestion.trigger || '';
      els.responseInput.value = suggestion.template || suggestion.goal || '';
      els.cooldownInput.value = String(suggestion.cooldownSeconds || 15);
      state.pendingActionType = suggestion.actionType || inferActionType(`${suggestion.trigger || ''} ${suggestion.template || ''}`);
      setFieldError(els.aiPrompt, false);
    } catch (error) {
      console.error(error);
      setFieldError(els.aiPrompt, true);
    } finally {
      setButtonBusy(els.generateButton, false, 'Generar propuesta');
    }
  }

  async function handleCreateCommand(event) {
    event.preventDefault();

    const isInterval = Boolean(els.intervalEnabled.checked);
    const trigger = normalizeTrigger(els.triggerInput.value);
    const response = els.responseInput.value.trim();
    const requiredUserLevel = els.levelSelect.value || 'Everyone';
    const cooldownSeconds = Number(els.cooldownInput.value || 15);
    const intervalMinutes = Number(els.intervalMinutes.value || 5);
    const selectedDatabase = els.commandDatabaseSelect.value;
    const selectedApi = els.commandApiSelect.value;
    const shouldCreateDatabase = selectedDatabase === '__new';
    const newDatabaseName = els.commandDatabaseName.value.trim();
    const newDatabaseFields = els.commandDatabaseFields.value.split(',').map((field) => field.trim()).filter(Boolean);
    const conditions = getCommandConditionsFromForm();
    const scheduleInvalid = conditions.schedule.enabled && (!conditions.schedule.start || !conditions.schedule.end);
    const categoriesInvalid = conditions.categories.enabled && !conditions.categories.names.length;

    const hasTrigger = isInterval || Boolean(trigger);
    const hasResponse = Boolean(response);
    setFieldError(els.triggerInput, !hasTrigger);
    setFieldError(els.responseInput, !hasResponse);
    setFieldError(els.commandDatabaseName, shouldCreateDatabase && !newDatabaseName);
    setFieldError(els.commandDatabaseFields, shouldCreateDatabase && !newDatabaseFields.length);
    setFieldError(els.commandTimeStart, scheduleInvalid);
    setFieldError(els.commandTimeEnd, scheduleInvalid);
    setFieldError(els.commandCategories, categoriesInvalid);

    if (!hasTrigger || !hasResponse || scheduleInvalid || categoriesInvalid || (shouldCreateDatabase && (!newDatabaseName || !newDatabaseFields.length))) return;

    setButtonBusy(els.createButton, true, 'Creando...');

    try {
      let linkedDatabaseId = selectedDatabase && selectedDatabase !== '__new' ? selectedDatabase : '';

      if (shouldCreateDatabase) {
        const database = await requestJson('/api/databases', {
          method: 'POST',
          body: {
            name: newDatabaseName,
            description: `Base creada desde el comando ${trigger}.`,
            fields: newDatabaseFields,
          },
        });
        state.databases.unshift(database);
        state.activeDatabaseId = database.id;
        linkedDatabaseId = database.id;
        renderDatabases();
        renderCommandDatabaseOptions(linkedDatabaseId);
      }

      const payload = {
        title: isInterval ? `Timer ${intervalMinutes} min` : trigger.replace(/^!/, ''),
        trigger: isInterval ? '' : trigger,
        goal: response,
        sourceType: linkedDatabaseId ? 'channel-db' : selectedApi ? 'external-api' : inferSourceType(response),
        actionType: state.pendingActionType || inferActionType(`${trigger} ${response}`),
        template: response,
        fallback: 'No hay respuesta disponible.',
        cooldownSeconds,
        requiredData: inferRequiredData(response, linkedDatabaseId),
        notes: [
          `Required User-Level: ${requiredUserLevel}`,
          linkedDatabaseId ? 'Base enlazada.' : '',
          selectedApi ? 'API externa enlazada.' : '',
        ].filter(Boolean).join(' '),
        requiredUserLevel,
        databaseId: linkedDatabaseId,
        apiIntegrationId: selectedApi,
        databaseMode: linkedDatabaseId ? 'random-row' : '',
        isInterval,
        intervalMinutes,
        conditions,
        enabled: true,
      };
      const editingId = state.editingCommandId;
      const command = await requestJson(editingId ? `/api/commands/${encodeURIComponent(editingId)}` : '/api/commands', {
        method: editingId ? 'PUT' : 'POST',
        body: payload,
      });

      if (editingId) {
        state.commands = state.commands.map((item) => item.id === editingId ? command : item);
      } else {
        state.commands.unshift(command);
      }
      renderCommands();
      resetCreateForm();
      setView('commands');
    } catch (error) {
      console.error(error);
      setFieldError(els.responseInput, true);
    } finally {
      setButtonBusy(els.createButton, false, 'Create');
    }
  }

  async function handleTableAction(event) {
    const button = event.target.closest('[data-command-action]');
    if (!button) return;

    const commandId = button.dataset.commandId;
    const command = state.commands.find((item) => item.id === commandId);
    if (!command) return;

    if (button.dataset.commandAction === 'edit') {
      openEditForm(command);
      return;
    }

    if (button.dataset.commandAction === 'delete') {
      await deleteCommand(command, button);
    }
  }

  function openEditForm(command) {
    resetCreateForm();
    state.editingCommandId = command.id;
    els.formTitle.textContent = `Editar ${command.isInterval ? 'timer' : (command.trigger || 'comando')}`;
    els.triggerInput.value = command.trigger || '';
    els.responseInput.value = command.template || command.goal || '';
    els.levelSelect.value = command.requiredUserLevel || 'Everyone';
    els.cooldownInput.value = String(command.cooldownSeconds || 15);
    els.intervalEnabled.checked = Boolean(command.isInterval);
    els.intervalMinutes.value = String(command.intervalMinutes || 5);
    const schedule = command.conditions?.schedule || {};
    const categories = command.conditions?.categories || {};
    els.scheduleEnabled.checked = Boolean(schedule.enabled);
    els.commandTimezone.value = schedule.timezone || getBrowserTimezone();
    els.commandTimeStart.value = schedule.start || '01:00';
    els.commandTimeEnd.value = schedule.end || '08:00';
    els.categoryEnabled.checked = Boolean(categories.enabled);
    els.commandCategories.value = Array.isArray(categories.names) ? categories.names.join(', ') : '';
    syncIntervalFields();
    syncCommandConditionFields();
    state.pendingActionType = command.actionType || inferActionType(`${command.trigger || ''} ${command.template || ''}`);
    renderCommandDatabaseOptions(command.databaseId || '');
    renderCommandApiOptions(command.apiIntegrationId || '');
    els.createButton.textContent = 'Guardar';
    setView('new-command');
    els.triggerInput.focus();
  }

  async function deleteCommand(command, button) {
    const trigger = command.trigger || command.title || 'este comando';
    const confirmed = await confirmAction(`Eliminar ${trigger}? Esta accion no se puede deshacer.`, 'Eliminar comando');
    if (!confirmed) return;

    setButtonBusy(button, true, '...');

    try {
      await requestJson(`/api/commands/${encodeURIComponent(command.id)}`, {
        method: 'DELETE',
      });
      state.commands = state.commands.filter((item) => item.id !== command.id);
      renderCommands();
    } catch (error) {
      console.error(error);
      await notify(`No pude eliminar ${trigger}. Probemos de nuevo.`, 'Comando no eliminado');
      setButtonBusy(button, false, '\u{1F5D1}');
    }
  }

  async function requestJson(url, options = {}) {
    const response = await fetch(url, {
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.message || data.error || `Error ${response.status}`);
    }

    return data;
  }

  function resetCreateForm() {
    state.editingCommandId = null;
    state.pendingActionType = 'none';
    els.createForm.reset();
    els.formTitle.textContent = 'Nuevo comando';
    els.cooldownInput.value = '15';
    els.intervalEnabled.checked = false;
    els.intervalMinutes.value = '5';
    els.scheduleEnabled.checked = false;
    els.commandTimezone.value = getBrowserTimezone();
    els.commandTimeStart.value = '01:00';
    els.commandTimeEnd.value = '08:00';
    els.categoryEnabled.checked = false;
    els.commandCategories.value = '';
    syncIntervalFields();
    syncCommandConditionFields();
    els.levelSelect.value = 'Everyone';
    els.createButton.textContent = 'Create';
    els.commandDatabaseName.value = '';
    els.commandDatabaseFields.value = '';
    renderCommandDatabaseOptions('');
    renderCommandApiOptions('');
    els.aiPanel.hidden = true;
    els.aiToggle.classList.remove('active');
    els.aiToggle.textContent = 'Create With AI';
    els.aiToggle.setAttribute('aria-expanded', 'false');
    [els.triggerInput, els.responseInput, els.aiPrompt, els.commandDatabaseName, els.commandDatabaseFields, els.commandTimeStart, els.commandTimeEnd, els.commandCategories].forEach((field) => setFieldError(field, false));
  }

  function syncIntervalFields() {
    const enabled = Boolean(els.intervalEnabled.checked);
    els.intervalMinutesField.hidden = !enabled;
    els.triggerInput.disabled = enabled;
    els.levelSelect.disabled = enabled;
    els.cooldownInput.disabled = enabled;
    els.userLevelField.classList.toggle('is-disabled', enabled);
    els.cooldownField.classList.toggle('is-disabled', enabled);
    els.triggerInput.placeholder = enabled ? 'No se usa trigger con intervalos' : '!discord';
    els.triggerHelp.textContent = enabled ? 'Este mensaje se publicara solo por intervalo.' : 'Debe comenzar con !';
    const switchLabel = els.intervalEnabled.closest('.switch-field')?.querySelector('span');
    if (switchLabel) switchLabel.textContent = enabled ? 'ON' : 'OFF';
    if (enabled) {
      els.triggerInput.value = '';
      setFieldError(els.triggerInput, false);
    }
    refreshEnhancedSelect(els.levelSelect);
  }

  function syncCommandConditionFields() {
    const scheduleEnabled = Boolean(els.scheduleEnabled.checked);
    const categoryEnabled = Boolean(els.categoryEnabled.checked);
    els.scheduleFields.hidden = !scheduleEnabled;
    els.categoryFields.hidden = !categoryEnabled;
    els.commandTimezone.disabled = !scheduleEnabled;
    els.commandTimeStart.disabled = !scheduleEnabled;
    els.commandTimeEnd.disabled = !scheduleEnabled;
    els.commandCategories.disabled = !categoryEnabled;

    const scheduleLabel = els.scheduleEnabled.closest('.switch-field')?.querySelector('span');
    if (scheduleLabel) scheduleLabel.textContent = scheduleEnabled ? 'ON' : 'OFF';

    const categoryLabel = els.categoryEnabled.closest('.switch-field')?.querySelector('span');
    if (categoryLabel) categoryLabel.textContent = categoryEnabled ? 'ON' : 'OFF';

    if (!scheduleEnabled) {
      setFieldError(els.commandTimeStart, false);
      setFieldError(els.commandTimeEnd, false);
    }
    if (!categoryEnabled) {
      setFieldError(els.commandCategories, false);
    }

    refreshEnhancedSelect(els.commandTimezone);
  }

  async function handleSongRequestClick(event) {
    const playButton = event.target.closest('[data-song-action="play-index"]');
    if (playButton) {
      state.songCurrentIndex = Number(playButton.dataset.songIndex || 0);
      state.songShouldAutoPlay = true;
      renderSongRequests();
      return;
    }

    const button = event.target.closest('[data-song-action="delete"]');
    if (!button) return;

    const songId = button.dataset.songId;
    if (!songId) return;
    const deleteIndex = state.songRequests.findIndex((request) => request.id === songId);

    setButtonBusy(button, true, '...');
    try {
      await requestJson(`/api/song-requests/${encodeURIComponent(songId)}`, { method: 'DELETE' });
      state.songRequests = state.songRequests.filter((request) => request.id !== songId);
      if (deleteIndex >= 0 && deleteIndex < state.songCurrentIndex) state.songCurrentIndex -= 1;
      if (deleteIndex === state.songCurrentIndex) destroyYouTubePlayer();
      renderSongRequests();
    } catch (error) {
      console.error(error);
      await notify('No pude eliminar esa cancion.', 'Cancion no eliminada');
      setButtonBusy(button, false, '\u{1F5D1}');
    }
  }

  async function removeSongRequest(songId) {
    if (!songId) return false;
    try {
      await requestJson(`/api/song-requests/${encodeURIComponent(songId)}`, { method: 'DELETE' });
      state.songRequests = state.songRequests.filter((request) => request.id !== songId);
      return true;
    } catch (error) {
      console.error(error);
      return false;
    }
  }

  async function advanceSongQueue(songId, { removeCurrent = false } = {}) {
    if (state.youtubeSkipInFlight) return;
    state.youtubeSkipInFlight = true;

    try {
      const requests = [...state.songRequests].sort((left, right) => new Date(left.createdAt || 0).getTime() - new Date(right.createdAt || 0).getTime());
      if (!requests.length) return;

      const currentIndex = requests.findIndex((request) => request.id === songId);
      const fallbackIndex = currentIndex >= 0 ? currentIndex : state.songCurrentIndex;

      if (removeCurrent && songId) {
        await removeSongRequest(songId);
      }

      const nextRequests = [...state.songRequests].sort((left, right) => new Date(left.createdAt || 0).getTime() - new Date(right.createdAt || 0).getTime());
      if (!nextRequests.length) {
        state.songCurrentIndex = 0;
        state.songShouldAutoPlay = false;
        destroyYouTubePlayer();
        renderSongRequests();
        return;
      }

      state.songCurrentIndex = removeCurrent
        ? Math.min(Math.max(fallbackIndex, 0), nextRequests.length - 1)
        : Math.min(Math.max(fallbackIndex + 1, 0), nextRequests.length - 1);
      state.songShouldAutoPlay = true;
      renderSongRequests();
    } finally {
      window.setTimeout(() => {
        state.youtubeSkipInFlight = false;
      }, 500);
    }
  }

  async function handleYouTubePlayerError(event) {
    const failedSongId = state.youtubeCurrentSongId;
    console.warn('YouTube no pudo reproducir el video, saltando al siguiente.', event?.data);
    await advanceSongQueue(failedSongId, { removeCurrent: true });
  }

  async function handleManualSongRequest(event) {
    event.preventDefault();
    const url = els.songManualUrl.value.trim();
    if (!url) {
      setFieldError(els.songManualUrl, true);
      return;
    }

    try {
      const request = await requestJson('/api/song-requests', {
        method: 'POST',
        body: { url, requestedBy: state.session.user || 'panel' },
      });
      state.songRequests.push(request);
      if (state.songRequests.length === 1) state.songCurrentIndex = 0;
      els.songManualUrl.value = '';
      setFieldError(els.songManualUrl, false);
      renderSongRequests();
    } catch (error) {
      console.error(error);
      setFieldError(els.songManualUrl, true);
      await notify('Usa un link valido de YouTube.', 'Link no valido');
    }
  }

  function showModal({ title = 'SunriseBOT', message = '', confirmLabel = 'Aceptar', cancelLabel = '' } = {}) {
    if (!els.modal) {
      return Promise.resolve(true);
    }

    els.modalTitle.textContent = title;
    els.modalMessage.textContent = message;
    els.modalConfirm.textContent = confirmLabel;
    els.modalCancel.textContent = cancelLabel || 'Cancelar';
    els.modalCancel.hidden = !cancelLabel;
    els.modal.hidden = false;
    els.modalConfirm.focus();

    return new Promise((resolve) => {
      const close = (result) => {
        els.modal.hidden = true;
        els.modalConfirm.onclick = null;
        els.modalCancel.onclick = null;
        els.modal.onclick = null;
        window.removeEventListener('keydown', onKeyDown);
        resolve(result);
      };

      const onKeyDown = (event) => {
        if (event.key === 'Escape') close(false);
      };

      els.modalConfirm.onclick = () => close(true);
      els.modalCancel.onclick = () => close(false);
      els.modal.onclick = (event) => {
        if (event.target === els.modal) close(false);
      };
      window.addEventListener('keydown', onKeyDown);
    });
  }

  function notify(message, title = 'SunriseBOT') {
    return showModal({ title, message, confirmLabel: 'Aceptar' });
  }

  function confirmAction(message, title = 'Confirmar') {
    return showModal({ title, message, confirmLabel: 'Aceptar', cancelLabel: 'Cancelar' });
  }

  function setButtonBusy(button, busy, label) {
    button.disabled = busy;
    button.textContent = label;
  }

  function setFieldError(field, hasError) {
    field.classList.toggle('field-error', hasError);
  }

  function previousSong() {
    if (!state.songRequests.length) return;
    state.songCurrentIndex = Math.max(0, state.songCurrentIndex - 1);
    state.songShouldAutoPlay = true;
    renderSongRequests();
  }

  function nextSong() {
    if (!state.songRequests.length) return;
    state.songCurrentIndex = Math.min(state.songRequests.length - 1, state.songCurrentIndex + 1);
    state.songShouldAutoPlay = true;
    renderSongRequests();
  }

  function toggleSongPlayback() {
    if (!state.youtubePlayer) return;
    const playerState = state.youtubePlayer.getPlayerState?.();
    if (playerState === window.YT?.PlayerState?.PLAYING) {
      state.songShouldAutoPlay = false;
      state.youtubePlayer.pauseVideo();
      setSongPlaying(false);
      return;
    }
    if (state.youtubePlayer.playVideo) {
      state.songShouldAutoPlay = true;
      state.youtubePlayer.playVideo();
      setSongPlaying(true);
    }
  }

  function setSongPlaying(isPlaying) {
    state.songPlaying = Boolean(isPlaying);
    els.songPlayButton.textContent = state.songPlaying ? '⏸' : '▶';
    els.songPlayButton.setAttribute('aria-label', state.songPlaying ? 'Pausar' : 'Reproducir');
  }

  function handleSongVolume() {
    state.songVolume = Number(els.songVolumeInput.value || 80);
    syncRangeProgress(els.songVolumeInput);
    if (state.youtubePlayer?.setVolume) state.youtubePlayer.setVolume(state.songVolume);
  }

  async function handleModerationClick(event) {
    const backButton = event.target.closest('[data-moderation-action="back"]');
    if (backButton) {
      state.moderationPanel = 'overview';
      renderModeration();
      return;
    }

    const deleteBlacklistButton = event.target.closest('[data-moderation-action="delete-blacklist-rule"]');
    if (deleteBlacklistButton) {
      const row = deleteBlacklistButton.closest('[data-blacklist-rule-id]');
      const setting = getBlacklistSetting();
      if (!row || !setting) return;
      const rules = getBlacklistRules(setting).filter((rule) => String(rule.id) !== row.dataset.blacklistRuleId);
      setBlacklistRules(setting, rules);
      await saveModerationSetting(setting);
      renderModeration();
      return;
    }

    const detailsButton = event.target.closest('[data-moderation-action="details"]');
    if (!detailsButton) return;

    const card = detailsButton.closest('[data-moderation-id]');
    if (card?.dataset.moderationId === 'blacklist') {
      state.moderationPanel = 'blacklist';
      renderModeration();
      return;
    }

    const details = card?.querySelector('.moderation-details');
    if (details) details.hidden = !details.hidden;
  }

  async function handleBlacklistSubmit(form) {
    const setting = getBlacklistSetting();
    if (!setting) return;
    const phrase = form.querySelector('[data-blacklist-field="phrase"]')?.value || '';
    const action = form.querySelector('[data-blacklist-field="action"]')?.value || 'timeout';
    const timeoutMinutes = form.querySelector('[data-blacklist-field="timeoutMinutes"]')?.value || 5;
    if (!phrase.trim()) {
      await notify('Escribe una palabra o frase para bloquear.', 'Blacklist');
      return;
    }
    const rules = getBlacklistRules(setting);
    rules.push({
      id: `rule_${Date.now()}`,
      phrase,
      action,
      timeoutMinutes,
    });
    setBlacklistRules(setting, rules);
    await saveModerationSetting(setting);
    renderModeration();
  }

  function syncBlacklistTimeoutField(scope) {
    const action = scope.querySelector('[data-blacklist-field="action"]')?.value;
    const timeoutInput = scope.querySelector('[data-blacklist-field="timeoutMinutes"]');
    const timeoutField = scope.querySelector('[data-blacklist-timeout-field]');
    if (!timeoutInput || !timeoutField) return;
    const needsTimeout = action === 'timeout';
    timeoutInput.disabled = !needsTimeout;
    timeoutInput.value = needsTimeout ? (timeoutInput.value || '5') : '';
    timeoutInput.placeholder = needsTimeout ? '5' : 'No aplica';
    timeoutField.classList.toggle('is-disabled', !needsTimeout);
  }

  function syncModerationTimeoutField(scope) {
    const action = scope.querySelector('[data-moderation-action-field="action"]')?.value;
    const timeoutInput = scope.querySelector('[data-moderation-action-field="timeoutMinutes"]');
    const timeoutField = scope.querySelector('[data-moderation-timeout-field]');
    if (!timeoutInput || !timeoutField) return;
    const needsTimeout = action === 'timeout';
    timeoutInput.disabled = !needsTimeout;
    timeoutInput.value = needsTimeout ? (timeoutInput.value || '5') : '';
    timeoutInput.placeholder = needsTimeout ? '5' : 'No aplica';
    timeoutField.classList.toggle('is-disabled', !needsTimeout);
  }

  async function handleModerationChange(event) {
    const target = event.target;
    const blacklistForm = target.closest('[data-moderation-action="add-blacklist-rule"]');
    if (blacklistForm) {
      if (target.dataset.blacklistField === 'action') syncBlacklistTimeoutField(blacklistForm);
      return;
    }

    const card = target.closest('[data-moderation-id]');
    const subview = target.closest('.moderation-subview');
    if (!card && !subview) return;

    const setting = subview
      ? getBlacklistSetting()
      : state.moderationSettings.find((item) => item.id === card.dataset.moderationId);
    if (!setting) return;

    if (target.dataset.moderationAction === 'toggle') {
      setting.enabled = target.checked;
      await saveModerationSetting(setting);
      renderModeration();
      return;
    }

    if (target.dataset.blacklistRuleField) {
      const row = target.closest('[data-blacklist-rule-id]');
      if (!row) return;
      const rules = getBlacklistRules(setting).map((rule) => {
        if (String(rule.id) !== row.dataset.blacklistRuleId) return rule;
        const nextRule = { ...rule, [target.dataset.blacklistRuleField]: target.value };
        if (target.dataset.blacklistRuleField === 'action' && ['delete', 'ban'].includes(target.value)) {
          nextRule.timeoutMinutes = rule.timeoutMinutes || 5;
        }
        return nextRule;
      });
      setBlacklistRules(setting, rules);
      await saveModerationSetting(setting);
      renderModeration();
      return;
    }

    if (target.dataset.moderationActionField) {
      const details = target.closest('.moderation-details');
      if (target.dataset.moderationActionField === 'action') {
        setting.action = ['warn', 'delete', 'timeout', 'ban'].includes(target.value) ? target.value : 'warn';
        syncModerationTimeoutField(details || card || subview);
      }
      if (target.dataset.moderationActionField === 'timeoutMinutes') {
        setting.timeoutSeconds = Math.max(60, Math.min(1209600, Math.round(Number(target.value || 1) * 60)));
      }
      if (setting.action !== 'timeout') {
        setting.timeoutSeconds = setting.timeoutSeconds || 300;
      }
      await saveModerationSetting(setting);
      return;
    }

    if (target.dataset.moderationField) {
      const field = target.dataset.moderationField;
      const value = target.value;
      setting.settings = setting.settings || {};
      setting.settings[field] = ['words', 'allowlist'].includes(field)
        ? value.split(',').map((item) => item.trim()).filter(Boolean)
        : Number(value);
      await saveModerationSetting(setting);
      return;
    }
  }

  async function saveModerationSetting(setting) {
    const updated = await requestJson(`/api/moderation/${encodeURIComponent(setting.id)}`, {
      method: 'PUT',
      body: {
        enabled: setting.enabled,
        action: setting.action,
        timeoutSeconds: setting.timeoutSeconds,
        settings: setting.settings,
      },
    });
    state.moderationSettings = state.moderationSettings.map((item) => item.id === updated.id ? updated : item);
  }

  function normalizeTrigger(value) {
    const clean = String(value || '').trim().replace(/\s+/g, '-').toLowerCase();
    if (!clean) return '';
    return clean.startsWith('!') ? clean : `!${clean}`;
  }

  function inferSourceType(response) {
    return /\{city\}|\{user\}|\{channel\}/i.test(response) ? 'channel-db' : 'static-text';
  }

  function inferActionType(value) {
    if (/\bruleta\b|roulette|\{chosen_number\}|\{result_number\}|\{result_message\}|\{value\}/i.test(value)) return 'roulette';
    if (/\bpdiarios\b|puntos diarios|daily points|\{awarded_points\}|\{balance\}/i.test(value)) return 'daily-points';
    if (/\branking\b|leaderboard|top puntos|\{ranking\}/i.test(value)) return 'ranking';
    return 'none';
  }

  function inferRequiredData(response, databaseId = '') {
    const required = [];
    if (/\{user\}/i.test(response)) required.push('user');
    if (/\{city\}/i.test(response)) required.push('city');
    if (/\{channel\}/i.test(response)) required.push('channel');
    if (databaseId) required.push('database');
    return required;
  }

  function getSongTitle(requestOrUrl) {
    if (requestOrUrl && typeof requestOrUrl === 'object') {
      return requestOrUrl.title || getSongTitle(requestOrUrl.url);
    }
    const url = requestOrUrl;
    try {
      const parsed = new URL(url);
      return parsed.hostname.replace(/^www\./, '') + parsed.pathname.slice(0, 52);
    } catch {
      return url || 'Cancion sin titulo';
    }
  }

  function getYouTubeVideoId(url) {
    try {
      const parsed = new URL(url);
      const hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
      if (hostname === 'youtu.be') {
        return parsed.pathname.split('/').filter(Boolean)[0] || '';
      }
      if (hostname === 'youtube.com' || hostname.endsWith('.youtube.com')) {
        return parsed.searchParams.get('v') || parsed.pathname.split('/').filter(Boolean).at(-1) || '';
      }
      return '';
    } catch {
      return '';
    }
  }

  function ensureYouTubeApi() {
    if (window.YT?.Player) return Promise.resolve();
    if (!state.youtubeApiLoading) {
      state.youtubeApiLoading = true;
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      document.head.appendChild(script);
    }
    return new Promise((resolve) => {
      const previous = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        if (typeof previous === 'function') previous();
        resolve();
      };
      if (window.YT?.Player) resolve();
    });
  }

  async function ensureYouTubePlayer(videoId, songId) {
    state.youtubeCurrentSongId = songId;
    await ensureYouTubeApi();
    if (!document.getElementById('youtube-song-player')) return;

    if (state.youtubePlayer?.loadVideoById && state.youtubePlayerReady) {
      if (state.songShouldAutoPlay) {
        state.youtubePlayer.loadVideoById(videoId);
      } else {
        state.youtubePlayer.cueVideoById(videoId);
      }
      return;
    }

    state.youtubePlayer = new window.YT.Player('youtube-song-player', {
      width: '100%',
      height: '320',
      videoId,
      host: 'https://www.youtube-nocookie.com',
      playerVars: {
        autoplay: state.songShouldAutoPlay ? 1 : 0,
        rel: 0,
        modestbranding: 1,
        playsinline: 1,
      },
      events: {
        onReady: (event) => {
          state.youtubePlayerReady = true;
          event.target.setVolume(state.songVolume);
          if (state.songShouldAutoPlay) {
            event.target.playVideo();
            setSongPlaying(true);
          } else {
            event.target.cueVideoById(videoId);
            setSongPlaying(false);
          }
        },
        onStateChange: (event) => {
          if (event.data === window.YT.PlayerState.ENDED) {
            state.songShouldAutoPlay = true;
            void advanceSongQueue(state.youtubeCurrentSongId);
          } else if (event.data === window.YT.PlayerState.PLAYING) {
            state.songShouldAutoPlay = true;
            setSongPlaying(true);
          } else if (event.data === window.YT.PlayerState.PAUSED) {
            state.songShouldAutoPlay = false;
            setSongPlaying(false);
          }
        },
        onError: (event) => {
          void handleYouTubePlayerError(event);
        },
      },
    });
  }

  function destroyYouTubePlayer() {
    if (state.youtubePlayer?.destroy) {
      try {
        state.youtubePlayer.destroy();
      } catch {
        // El iframe pudo haber sido removido al cambiar de vista.
      }
    }
    state.youtubePlayer = null;
    state.youtubePlayerReady = false;
    setSongPlaying(false);
  }

  function getDatabaseSize(database) {
    const json = JSON.stringify(database || {});
    return new Blob([json]).size;
  }

  function formatBytes(bytes) {
    const size = Number(bytes || 0);
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / 1024 / 1024).toFixed(1)} MB`;
  }

  function normalize(value) {
    return String(value || '')
      .trim()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  function formatDate(value) {
    if (!value) return 'Sin fecha';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Sin fecha';
    return date.toLocaleString('es-AR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
});

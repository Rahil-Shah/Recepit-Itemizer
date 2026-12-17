namespace ReceiptRing {
  const categories = Config.CATEGORIES;
  const idService = new Services.IdService();
  const currencyFormatService = new Services.CurrencyFormatService();
  const categoryRuleStorageService = new Services.CategoryRuleStorageService("receipt-ring-category-rules");
  const categorizationService = new Services.CategorizationService(categories, categoryRuleStorageService);
  const parserService = new Services.ReceiptParserService(categorizationService, idService);
  const storageService = new Services.StorageService("receipt-ring-items");
  const splitCalculatorService = new Services.SplitCalculatorService();
  const lineSelectionService = new Services.LineSelectionService();
  const imagePreviewService = new Services.ImagePreviewService();
  const receiptImageService = new Services.ReceiptImageService();
  const geminiService = new Services.GeminiService();
  const receiptApiService = new Services.ReceiptApiService();
  const authApiService = new Services.AuthApiService();
  const bankApiService = new Services.BankApiService();
  const peopleApiService = new Services.PeopleApiService();
  const spendingAggregatorService = new Services.SpendingAggregatorService(categories);
  const rentEntryApiService = new Services.RentEntryApiService();
  const educationExportApiService = new Services.EducationExportApiService();
  const notificationService = new Services.NotificationService();
  const insightsService = new Services.InsightsService(spendingAggregatorService);
  const preferencesService = new Services.PreferencesService(localStorage);
  const accountApiService = new Services.AccountApiService();
  const adminApiService = new Services.AdminApiService();
  const adminBackupService = new Services.AdminBackupService(async (url) => {
    const response = await fetch(url, { credentials: "same-origin" });
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new Error(body.error || `Backup failed (${response.status}).`);
    return body;
  });
  const dataExportService = new Services.DataExportService(
    (receiptId) => receiptApiService.imageUrl(receiptId),
    (entryId) => `/api/rent-entries/${encodeURIComponent(entryId)}/photo`
  );

  // Identification, cheapest tier first. The alias store is what makes the
  // second receipt from a shop mostly free, so it gets the API backend that
  // keeps corrections between sessions; the dictionary and the model sit
  // behind it in that order.
  const labelNormalizerService = new Services.LabelNormalizerService();
  const itemAliasStoreService = new Services.ItemAliasStoreService(
    labelNormalizerService,
    new Services.ItemAliasApiService()
  );
  const dictionaryResolverService = new Services.DictionaryResolverService(labelNormalizerService);
  const itemIdentityService = new Services.ItemIdentityService(
    itemAliasStoreService,
    dictionaryResolverService,
    new Services.ItemIdentityApiService()
  );
  const elements = new UI.DomRegistryFactory().create();
  // Motion and the theme toggle: everything in it is optional polish.
  UI.MotionLayer.install();
  // Any loader written into the page's own markup gets its drawing here.
  UI.mountLoaders(document);
  const categoryPromptView = new UI.CategoryPromptView(categories, elements);
  const splitWorkspaceView = new UI.SplitWorkspaceView(
    currencyFormatService,
    receiptApiService,
    new UI.PersonFilterView(currencyFormatService, splitCalculatorService)
  );
  const budgetRingView = new UI.BudgetRingView(currencyFormatService);
  const monthlyTrendView = new UI.MonthlyTrendView(currencyFormatService);
  const rentEntriesView = new UI.RentEntriesView(currencyFormatService);
  const authView = new UI.AuthView(elements, authApiService);
  const landingView = new UI.LandingView(elements);

  const controller = new App.AppController(
    elements,
    parserService,
    categorizationService,
    categoryRuleStorageService,
    storageService,
    currencyFormatService,
    imagePreviewService,
    receiptImageService,
    geminiService,
    categoryPromptView,
    splitWorkspaceView,
    splitCalculatorService,
    lineSelectionService,
    idService,
    receiptApiService,
    bankApiService,
    spendingAggregatorService,
    budgetRingView,
    monthlyTrendView,
    peopleApiService,
    rentEntryApiService,
    rentEntriesView,
    notificationService,
    itemIdentityService,
    itemAliasStoreService,
    authApiService,
    educationExportApiService,
    dataExportService,
    insightsService,
    new UI.InsightsView(currencyFormatService),
    adminBackupService,
    preferencesService,
    new UI.ShareReceiptView(elements, receiptApiService)
  );

  // Gate the app behind authentication: nothing starts until a session exists.
  let started = false;
  const startApp = (user: Services.AuthUser): void => {
    if (started) return;
    started = true;
    // Settings is every account's; the admin tools are started only for an
    // admin (the server refuses their routes to anyone else regardless).
    const settings = new App.AccountSettingsController(accountApiService, preferencesService, notificationService);
    settings.start(user);
    const assistantApiService = new Services.AssistantApiService();
    const assistants = new App.AssistantSettingsController(assistantApiService, notificationService);
    assistants.start();
    const assistantPermissions = new App.AssistantPermissionsController(assistantApiService);
    assistantPermissions.start();
    controller.hooks.onShowSettings = () => {
      settings.show();
      assistants.show();
      void assistantPermissions.show();
    };
    if (user.isAdmin) {
      const admin = new App.AdminToolsController(
        adminApiService,
        new UI.AdminView(currencyFormatService),
        notificationService,
        user.id
      );
      admin.start();
      controller.hooks.onShowAdmin = () => void admin.load();
    }
    appPath = () => controller.currentPath();
    // Read before start(), which rewrites the address to the opening tab's.
    const wantsHome = window.location.pathname === "/home";
    controller.start(user);
    if (wantsHome) {
      history.replaceState({ view: "landing" }, "", "/home");
      showLanding(true);
    }
  };

  // Which surface the page shows. The stylesheet hides everything but the
  // brand mark while this is "pending", the app while "anon", and the landing
  // page while "user" -- so a signed-in visitor never sees the landing page
  // flash, and a new one never sees an empty workspace.
  const setAuthState = (state: "pending" | "anon" | "user"): void => {
    document.body.dataset.auth = state;
  };

  // A signed-in user can still visit the public home page: the logo in the
  // app bar opens it, and its "Open app" button (or Back) returns. Kept in
  // history so the browser's Back button behaves the way it looks like it
  // should.
  const showLanding = (show: boolean): void => {
    if (show) {
      document.body.dataset.view = "landing";
    } else {
      delete document.body.dataset.view;
    }
    window.scrollTo(0, 0);
  };
  // The home page lives at /home for a signed-in visitor; the app's tabs at
  // /split, /history, /budgets (see App.TAB_PATHS).
  let appPath = (): string => App.TAB_PATHS.receipts;
  let pushedLanding = false;
  const openLanding = (): void => {
    if (document.body.dataset.view === "landing") return;
    history.pushState({ view: "landing" }, "", "/home");
    pushedLanding = true;
    showLanding(true);
  };
  const openApp = (): void => {
    if (pushedLanding && (history.state as { view?: string } | null)?.view === "landing") {
      history.back();
    } else {
      history.replaceState(null, "", appPath());
      showLanding(false);
    }
  };
  // Judged by the path, not the entry's state: following an in-page link
  // (#faq) on the home page adds an entry with no state of its own.
  window.addEventListener("popstate", () => {
    if (document.body.dataset.auth !== "user") return;
    showLanding(window.location.pathname === "/home");
  });
  elements.appBrandLink.addEventListener("click", (event) => {
    event.preventDefault();
    openLanding();
  });

  authView.init();
  landingView.init((mode) => authView.show(mode), openApp);
  authView.onAuthenticated = (user) => {
    authView.hide();
    setAuthState("user");
    startApp(user);
  };
  elements.logoutButton.addEventListener("click", () => {
    void authApiService.logout().finally(() => window.location.reload());
  });

  void (async () => {
    try {
      const user = await authApiService.me();
      setAuthState("user");
      startApp(user);
    } catch {
      setAuthState("anon");
    }
  })();
}

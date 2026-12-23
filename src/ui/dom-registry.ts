namespace ReceiptRing.UI {
  export interface DomRegistry {
    sampleButton: HTMLButtonElement;
    receiptImage: HTMLInputElement;
    dropzone: HTMLElement;
    receiptPreviewWrap: HTMLElement;
    receiptPreview: HTMLImageElement;
    clearImageButton: HTMLButtonElement;
    ocrStatus: HTMLElement;
    ocrStatusText: HTMLElement;
    retryParseButton: HTMLButtonElement;
    receiptText: HTMLTextAreaElement;
    openCameraButton: HTMLButtonElement;
    cameraModal: HTMLElement;
    cameraVideo: HTMLVideoElement;
    cameraCanvas: HTMLCanvasElement;
    closeCameraButton: HTMLButtonElement;
    capturePhotoButton: HTMLButtonElement;
    parseButton: HTMLButtonElement;
    clearButton: HTMLButtonElement;
    receiptLinesList: HTMLElement;
    selectAllLines: HTMLInputElement;
    batchBar: HTMLElement;
    batchCount: HTMLElement;
    batchActions: HTMLElement;
    batchClearButton: HTMLButtonElement;
    identifyItemsButton: HTMLButtonElement;
    identifyStatus: HTMLElement;
    identifyStatusText: HTMLElement;
    emptyState: HTMLElement;
    unassignedCount: HTMLElement;
    storeNameInput: HTMLInputElement;
    receiptCategory: HTMLSelectElement;
    personNameInput: HTMLInputElement;
    addPersonButton: HTMLButtonElement;
    peopleList: HTMLElement;
    taxInput: HTMLInputElement;
    splitTotalsList: HTMLElement;
    saveReceiptButton: HTMLButtonElement;
    saveStatus: HTMLElement;
    editBanner: HTMLElement;
    editBannerTitle: HTMLElement;
    editBannerMeta: HTMLElement;
    cancelEditButton: HTMLButtonElement;
    itemCount: HTMLElement;
    receiptTotal: HTMLElement;
    receiptTotalCheck: HTMLElement;
    tabButtons: HTMLButtonElement[];
    receiptsView: HTMLElement;
    historyView: HTMLElement;
    budgetingView: HTMLElement;
    historyList: HTMLElement;
    historyEmpty: HTMLElement;
    refreshHistoryButton: HTMLButtonElement;
    categoryPrompt: HTMLElement;
    categoryPromptItem: HTMLElement;
    categoryPromptSelect: HTMLSelectElement;
    categoryPromptRemember: HTMLInputElement;
    categoryPromptSkip: HTMLButtonElement;
    categoryPromptSave: HTMLButtonElement;
    settingsButton: HTMLButtonElement;
    settingsView: HTMLElement;
    adminView: HTMLElement;
    closeAdminButton: HTMLButtonElement;
    openAdminButtons: HTMLButtonElement[];
    geminiApiKey: HTMLInputElement;
    geminiModel: HTMLSelectElement;
    geminiKeyStatus: HTMLElement;
    removeKeyButton: HTMLButtonElement;
    closeSettingsButton: HTMLButtonElement;
    saveSettingsButton: HTMLButtonElement;
    pasteJsonButton: HTMLButtonElement;
    pasteJsonModal: HTMLElement;
    pasteJsonText: HTMLTextAreaElement;
    pasteJsonStatus: HTMLElement;
    closePasteJsonButton: HTMLButtonElement;
    importPasteJsonButton: HTMLButtonElement;
    landingView: HTMLElement;
    landingMenu: HTMLElement;
    landingMenuToggle: HTMLButtonElement;
    authActionButtons: HTMLButtonElement[];
    openAppButtons: HTMLButtonElement[];
    categorizeMonthButton: HTMLButtonElement;
    exportAllDataButtons: HTMLButtonElement[];
    databaseBackupButton: HTMLButtonElement;
    backupIncludeSecrets: HTMLInputElement;
    recentReceipts: HTMLElement;
    historyOverview: HTMLElement;
    historySearch: HTMLInputElement;
    historyNoMatch: HTMLElement;
    monthGlance: HTMLElement;
    tabJumpButtons: HTMLButtonElement[];
    categorizeMonthNote: HTMLElement;
    appBrandLink: HTMLAnchorElement;
    authOverlay: HTMLElement;
    authCloseButton: HTMLButtonElement;
    authForm: HTMLFormElement;
    authTitle: HTMLElement;
    authSubtitle: HTMLElement;
    authNameField: HTMLElement;
    authName: HTMLInputElement;
    authEmail: HTMLInputElement;
    authPassword: HTMLInputElement;
    authSubmit: HTMLButtonElement;
    authError: HTMLElement;
    authSwitchText: HTMLElement;
    authToggle: HTMLButtonElement;
    logoutButton: HTMLButtonElement;
    monthlyTrend: HTMLElement;
    budgetMonth: HTMLSelectElement;
    budgetRing: HTMLElement;
    budgetLegend: HTMLElement;
    connectBankButton: HTMLButtonElement;
    refreshTransactionsButton: HTMLButtonElement;
    bankStatus: HTMLElement;
    bankConnections: HTMLElement;
    transactionsList: HTMLElement;
    transactionsEmpty: HTMLElement;
    transactionReceiptFile: HTMLInputElement;
    rentEntryModal: HTMLElement;
    rentEntryDate: HTMLInputElement;
    rentEntryAmount: HTMLInputElement;
    rentEntryProperty: HTMLInputElement;
    rentEntryPhoto: HTMLInputElement;
    rentEntryCancelButton: HTMLButtonElement;
    rentEntrySaveButton: HTMLButtonElement;
    shareModal: HTMLElement;
    shareTitle: HTMLElement;
    shareDurationAmount: HTMLInputElement;
    shareDurationUnit: HTMLSelectElement;
    shareCanEdit: HTMLInputElement;
    shareCreateButton: HTMLButtonElement;
    shareStatus: HTMLElement;
    shareResult: HTMLElement;
    shareLinkInput: HTMLInputElement;
    shareCopyButton: HTMLButtonElement;
    shareActive: HTMLElement;
    shareActiveList: HTMLElement;
    shareCloseButton: HTMLButtonElement;
    receiptLinkModal: HTMLElement;
    receiptLinkList: HTMLElement;
    receiptLinkEmpty: HTMLElement;
    receiptLinkFor: HTMLElement;
    receiptLinkFilter: HTMLElement;
    receiptLinkSearch: HTMLInputElement;
    receiptLinkNoMatch: HTMLElement;
    receiptLinkCancelButton: HTMLButtonElement;
    transactionLinkModal: HTMLElement;
    transactionLinkList: HTMLElement;
    transactionLinkEmpty: HTMLElement;
    transactionLinkCancelButton: HTMLButtonElement;
    educationFoodTotal: HTMLElement;
    educationRentTotal: HTMLElement;
    educationExpensesTotal: HTMLElement;
    educationExportButton: HTMLButtonElement;
    spendingExportButton: HTMLButtonElement;
    educationExportModal: HTMLElement;
    educationExportForm: HTMLElement;
    educationExportFormatInputs: HTMLInputElement[];
    educationExportScope: HTMLSelectElement;
    educationExportMonthField: HTMLElement;
    educationExportMonth: HTMLInputElement;
    educationExportYearField: HTMLElement;
    educationExportYear: HTMLSelectElement;
    educationExportCancelButton: HTMLButtonElement;
    educationExportDownloadButton: HTMLButtonElement;
    foodSection: HTMLElement;
    foodItemsList: HTMLElement;
    foodEmpty: HTMLElement;
    rentSection: HTMLElement;
    rentEntriesList: HTMLElement;
    rentEmpty: HTMLElement;
    addRentEntryButton: HTMLButtonElement;
    deleteAccountPassword: HTMLInputElement;
    deleteAccountButton: HTMLButtonElement;
    deleteAccountStatus: HTMLElement;
  }

  export class DomRegistryFactory {
    create(): DomRegistry {
      return {
        sampleButton: this.getElement("#sampleButton", HTMLButtonElement),
        receiptImage: this.getElement("#receiptImage", HTMLInputElement),
        dropzone: this.getElement("#dropzone", HTMLElement),
        receiptPreviewWrap: this.getElement("#receiptPreviewWrap", HTMLElement),
        receiptPreview: this.getElement("#receiptPreview", HTMLImageElement),
        clearImageButton: this.getElement("#clearImageButton", HTMLButtonElement),
        ocrStatus: this.getElement("#ocrStatus", HTMLElement),
        ocrStatusText: this.getElement("#ocrStatusText", HTMLElement),
        retryParseButton: this.getElement("#retryParseButton", HTMLButtonElement),
        receiptText: this.getElement("#receiptText", HTMLTextAreaElement),
        openCameraButton: this.getElement("#openCameraButton", HTMLButtonElement),
        cameraModal: this.getElement("#cameraModal", HTMLElement),
        cameraVideo: this.getElement("#cameraVideo", HTMLVideoElement),
        cameraCanvas: this.getElement("#cameraCanvas", HTMLCanvasElement),
        closeCameraButton: this.getElement("#closeCameraButton", HTMLButtonElement),
        capturePhotoButton: this.getElement("#capturePhotoButton", HTMLButtonElement),
        parseButton: this.getElement("#parseButton", HTMLButtonElement),
        clearButton: this.getElement("#clearButton", HTMLButtonElement),
        receiptLinesList: this.getElement("#receiptLinesList", HTMLElement),
        selectAllLines: this.getElement("#selectAllLines", HTMLInputElement),
        batchBar: this.getElement("#batchBar", HTMLElement),
        batchCount: this.getElement("#batchCount", HTMLElement),
        batchActions: this.getElement("#batchActions", HTMLElement),
        batchClearButton: this.getElement("#batchClearButton", HTMLButtonElement),
        identifyItemsButton: this.getElement("#identifyItemsButton", HTMLButtonElement),
        identifyStatus: this.getElement("#identifyStatus", HTMLElement),
        identifyStatusText: this.getElement("#identifyStatusText", HTMLElement),
        emptyState: this.getElement("#emptyState", HTMLElement),
        unassignedCount: this.getElement("#unassignedCount", HTMLElement),
        storeNameInput: this.getElement("#storeNameInput", HTMLInputElement),
        receiptCategory: this.getElement("#receiptCategory", HTMLSelectElement),
        personNameInput: this.getElement("#personNameInput", HTMLInputElement),
        addPersonButton: this.getElement("#addPersonButton", HTMLButtonElement),
        peopleList: this.getElement("#peopleList", HTMLElement),
        taxInput: this.getElement("#taxInput", HTMLInputElement),
        splitTotalsList: this.getElement("#splitTotalsList", HTMLElement),
        saveReceiptButton: this.getElement("#saveReceiptButton", HTMLButtonElement),
        saveStatus: this.getElement("#saveStatus", HTMLElement),
        editBanner: this.getElement("#editBanner", HTMLElement),
        editBannerTitle: this.getElement("#editBannerTitle", HTMLElement),
        editBannerMeta: this.getElement("#editBannerMeta", HTMLElement),
        cancelEditButton: this.getElement("#cancelEditButton", HTMLButtonElement),
        itemCount: this.getElement("#itemCount", HTMLElement),
        receiptTotal: this.getElement("#receiptTotal", HTMLElement),
        receiptTotalCheck: this.getElement("#receiptTotalCheck", HTMLElement),
        tabButtons: Array.from(document.querySelectorAll(".tab-button")).filter(
          (element): element is HTMLButtonElement => element instanceof HTMLButtonElement
        ),
        receiptsView: this.getElement("#receiptsView", HTMLElement),
        historyView: this.getElement("#historyView", HTMLElement),
        budgetingView: this.getElement("#budgetingView", HTMLElement),
        historyList: this.getElement("#historyList", HTMLElement),
        historyEmpty: this.getElement("#historyEmpty", HTMLElement),
        refreshHistoryButton: this.getElement("#refreshHistoryButton", HTMLButtonElement),
        categoryPrompt: this.getElement("#categoryPrompt", HTMLElement),
        categoryPromptItem: this.getElement("#categoryPromptItem", HTMLElement),
        categoryPromptSelect: this.getElement("#categoryPromptSelect", HTMLSelectElement),
        categoryPromptRemember: this.getElement("#categoryPromptRemember", HTMLInputElement),
        categoryPromptSkip: this.getElement("#categoryPromptSkip", HTMLButtonElement),
        categoryPromptSave: this.getElement("#categoryPromptSave", HTMLButtonElement),
        settingsButton: this.getElement("#settingsButton", HTMLButtonElement),
        settingsView: this.getElement("#settingsView", HTMLElement),
        adminView: this.getElement("#adminView", HTMLElement),
        closeAdminButton: this.getElement("#closeAdminButton", HTMLButtonElement),
        openAdminButtons: Array.from(document.querySelectorAll("[data-open-admin]")).filter(
          (element): element is HTMLButtonElement => element instanceof HTMLButtonElement
        ),
        geminiApiKey: this.getElement("#geminiApiKey", HTMLInputElement),
        geminiModel: this.getElement("#geminiModel", HTMLSelectElement),
        geminiKeyStatus: this.getElement("#geminiKeyStatus", HTMLElement),
        removeKeyButton: this.getElement("#removeKeyButton", HTMLButtonElement),
        closeSettingsButton: this.getElement("#closeSettingsButton", HTMLButtonElement),
        saveSettingsButton: this.getElement("#saveSettingsButton", HTMLButtonElement),
        pasteJsonButton: this.getElement("#pasteJsonButton", HTMLButtonElement),
        pasteJsonModal: this.getElement("#pasteJsonModal", HTMLElement),
        pasteJsonText: this.getElement("#pasteJsonText", HTMLTextAreaElement),
        pasteJsonStatus: this.getElement("#pasteJsonStatus", HTMLElement),
        closePasteJsonButton: this.getElement("#closePasteJsonButton", HTMLButtonElement),
        importPasteJsonButton: this.getElement("#importPasteJsonButton", HTMLButtonElement),
        landingView: this.getElement("#landingView", HTMLElement),
        landingMenu: this.getElement("#landingMenu", HTMLElement),
        landingMenuToggle: this.getElement("#landingMenuToggle", HTMLButtonElement),
        authActionButtons: Array.from(document.querySelectorAll("[data-auth-action]")).filter(
          (element): element is HTMLButtonElement => element instanceof HTMLButtonElement
        ),
        openAppButtons: Array.from(document.querySelectorAll("[data-app-action='open']")).filter(
          (element): element is HTMLButtonElement => element instanceof HTMLButtonElement
        ),
        appBrandLink: this.getElement("#appBrandLink", HTMLAnchorElement),
        categorizeMonthButton: this.getElement("#categorizeMonthButton", HTMLButtonElement),
        exportAllDataButtons: Array.from(document.querySelectorAll("[data-export-all]")).filter(
          (element): element is HTMLButtonElement => element instanceof HTMLButtonElement
        ),
        recentReceipts: this.getElement("#recentReceipts", HTMLElement),
        databaseBackupButton: this.getElement("#databaseBackupButton", HTMLButtonElement),
        backupIncludeSecrets: this.getElement("#backupIncludeSecrets", HTMLInputElement),
        historyOverview: this.getElement("#historyOverview", HTMLElement),
        historySearch: this.getElement("#historySearch", HTMLInputElement),
        historyNoMatch: this.getElement("#historyNoMatch", HTMLElement),
        monthGlance: this.getElement("#monthGlance", HTMLElement),
        tabJumpButtons: Array.from(document.querySelectorAll("[data-tab-jump]")).filter(
          (element): element is HTMLButtonElement => element instanceof HTMLButtonElement
        ),
        categorizeMonthNote: this.getElement("#categorizeMonthNote", HTMLElement),
        authOverlay: this.getElement("#authOverlay", HTMLElement),
        authCloseButton: this.getElement("#authCloseButton", HTMLButtonElement),
        authForm: this.getElement("#authForm", HTMLFormElement),
        authTitle: this.getElement("#authTitle", HTMLElement),
        authSubtitle: this.getElement("#authSubtitle", HTMLElement),
        authNameField: this.getElement("#authNameField", HTMLElement),
        authName: this.getElement("#authName", HTMLInputElement),
        authEmail: this.getElement("#authEmail", HTMLInputElement),
        authPassword: this.getElement("#authPassword", HTMLInputElement),
        authSubmit: this.getElement("#authSubmit", HTMLButtonElement),
        authError: this.getElement("#authError", HTMLElement),
        authSwitchText: this.getElement("#authSwitchText", HTMLElement),
        authToggle: this.getElement("#authToggle", HTMLButtonElement),
        logoutButton: this.getElement("#logoutButton", HTMLButtonElement),
        monthlyTrend: this.getElement("#monthlyTrend", HTMLElement),
        budgetMonth: this.getElement("#budgetMonth", HTMLSelectElement),
        budgetRing: this.getElement("#budgetRing", HTMLElement),
        budgetLegend: this.getElement("#budgetLegend", HTMLElement),
        connectBankButton: this.getElement("#connectBankButton", HTMLButtonElement),
        refreshTransactionsButton: this.getElement("#refreshTransactionsButton", HTMLButtonElement),
        bankStatus: this.getElement("#bankStatus", HTMLElement),
        bankConnections: this.getElement("#bankConnections", HTMLElement),
        transactionsList: this.getElement("#transactionsList", HTMLElement),
        transactionReceiptFile: this.getElement("#transactionReceiptFile", HTMLInputElement),
        transactionsEmpty: this.getElement("#transactionsEmpty", HTMLElement),
        addRentEntryButton: this.getElement("#addRentEntryButton", HTMLButtonElement),
        deleteAccountPassword: this.getElement("#deleteAccountPassword", HTMLInputElement),
        deleteAccountButton: this.getElement("#deleteAccountButton", HTMLButtonElement),
        deleteAccountStatus: this.getElement("#deleteAccountStatus", HTMLElement),
        shareModal: this.getElement("#shareModal", HTMLElement),
        shareTitle: this.getElement("#shareTitle", HTMLElement),
        shareDurationAmount: this.getElement("#shareDurationAmount", HTMLInputElement),
        shareDurationUnit: this.getElement("#shareDurationUnit", HTMLSelectElement),
        shareCanEdit: this.getElement("#shareCanEdit", HTMLInputElement),
        shareCreateButton: this.getElement("#shareCreateButton", HTMLButtonElement),
        shareStatus: this.getElement("#shareStatus", HTMLElement),
        shareResult: this.getElement("#shareResult", HTMLElement),
        shareLinkInput: this.getElement("#shareLinkInput", HTMLInputElement),
        shareCopyButton: this.getElement("#shareCopyButton", HTMLButtonElement),
        shareActive: this.getElement("#shareActive", HTMLElement),
        shareActiveList: this.getElement("#shareActiveList", HTMLElement),
        shareCloseButton: this.getElement("#shareCloseButton", HTMLButtonElement),
        rentEntriesList: this.getElement("#rentEntriesList", HTMLElement),
        rentEntryModal: this.getElement("#rentEntryModal", HTMLElement),
        rentEntryDate: this.getElement("#rentEntryDate", HTMLInputElement),
        rentEntryAmount: this.getElement("#rentEntryAmount", HTMLInputElement),
        rentEntryProperty: this.getElement("#rentEntryProperty", HTMLInputElement),
        rentEntryPhoto: this.getElement("#rentEntryPhoto", HTMLInputElement),
        rentEntryCancelButton: this.getElement("#rentEntryCancelButton", HTMLButtonElement),
        rentEntrySaveButton: this.getElement("#rentEntrySaveButton", HTMLButtonElement),
        receiptLinkModal: this.getElement("#receiptLinkModal", HTMLElement),
        receiptLinkList: this.getElement("#receiptLinkList", HTMLElement),
        receiptLinkEmpty: this.getElement("#receiptLinkEmpty", HTMLElement),
        receiptLinkFor: this.getElement("#receiptLinkFor", HTMLElement),
        receiptLinkFilter: this.getElement("#receiptLinkFilter", HTMLElement),
        receiptLinkSearch: this.getElement("#receiptLinkSearch", HTMLInputElement),
        receiptLinkNoMatch: this.getElement("#receiptLinkNoMatch", HTMLElement),
        receiptLinkCancelButton: this.getElement("#receiptLinkCancelButton", HTMLButtonElement),
        transactionLinkModal: this.getElement("#transactionLinkModal", HTMLElement),
        transactionLinkList: this.getElement("#transactionLinkList", HTMLElement),
        transactionLinkEmpty: this.getElement("#transactionLinkEmpty", HTMLElement),
        transactionLinkCancelButton: this.getElement("#transactionLinkCancelButton", HTMLButtonElement),
        educationFoodTotal: this.getElement("#educationFoodTotal", HTMLElement),
        educationRentTotal: this.getElement("#educationRentTotal", HTMLElement),
        educationExpensesTotal: this.getElement("#educationExpensesTotal", HTMLElement),
        educationExportButton: this.getElement("#educationExportButton", HTMLButtonElement),
        spendingExportButton: this.getElement("#spendingExportButton", HTMLButtonElement),
        educationExportModal: this.getElement("#educationExportModal", HTMLElement),
        educationExportForm: this.getElement("#educationExportForm", HTMLElement),
        educationExportFormatInputs: Array.from(document.querySelectorAll('input[name="educationExportFormat"]')).filter(
          (element): element is HTMLInputElement => element instanceof HTMLInputElement
        ),
        educationExportScope: this.getElement("#educationExportScope", HTMLSelectElement),
        educationExportMonthField: this.getElement("#educationExportMonthField", HTMLElement),
        educationExportMonth: this.getElement("#educationExportMonth", HTMLInputElement),
        educationExportYearField: this.getElement("#educationExportYearField", HTMLElement),
        educationExportYear: this.getElement("#educationExportYear", HTMLSelectElement),
        educationExportCancelButton: this.getElement("#educationExportCancelButton", HTMLButtonElement),
        educationExportDownloadButton: this.getElement("#educationExportDownloadButton", HTMLButtonElement),
        foodSection: this.getElement("#foodSection", HTMLElement),
        foodItemsList: this.getElement("#foodItemsList", HTMLElement),
        foodEmpty: this.getElement("#foodEmpty", HTMLElement),
        rentSection: this.getElement("#rentSection", HTMLElement),
        rentEmpty: this.getElement("#rentEmpty", HTMLElement)
      };
    }

    private getElement<T extends Element>(
      selector: string,
      constructorReference: new (...args: any[]) => T
    ): T {
      const element = document.querySelector(selector);
      if (!(element instanceof constructorReference)) {
        throw new Error(`Missing expected element: ${selector}`);
      }

      return element;
    }
  }
}

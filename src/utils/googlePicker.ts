/**
 * SONORA — Google Picker Folder Authorization Client (Phase 2.1)
 * - Uses the official client-side Google Picker JS widget (`https://apis.google.com/js/api.js`)
 *   to explicitly authorize the owner's selected destination music folder for `drive.file` uploads.
 * - Never uses a developer key (per Google Workspace Picker guidelines for OAuth-token Picker usage).
 * - Uses iframe-safe `ancestorOrigins` origin resolution so Google Picker works seamlessly in preview iframes.
 */

interface GooglePickerDoc {
  id: string;
  name: string;
  mimeType?: string;
  parentId?: string;
  url?: string;
}

interface GooglePickerCallbackData {
  action: string;
  docs?: GooglePickerDoc[];
}

interface GooglePickerDocsView {
  setIncludeFolders: (include: boolean) => GooglePickerDocsView;
  setSelectFolderEnabled: (enabled: boolean) => GooglePickerDocsView;
  setMimeTypes: (mimeTypes: string) => GooglePickerDocsView;
  setMode?: (mode: string) => GooglePickerDocsView;
}

interface GooglePickerBuilderInstance {
  addView: (view: unknown) => GooglePickerBuilderInstance;
  setOAuthToken: (token: string) => GooglePickerBuilderInstance;
  setCallback: (cb: (data: GooglePickerCallbackData) => void) => GooglePickerBuilderInstance;
  setOrigin: (origin: string) => GooglePickerBuilderInstance;
  setTitle: (title: string) => GooglePickerBuilderInstance;
  build: () => { setVisible: (visible: boolean) => void };
}

interface GooglePickerGlobal {
  picker?: {
    PickerBuilder: new () => GooglePickerBuilderInstance;
    DocsView: new (viewId?: string) => GooglePickerDocsView;
    ViewId: {
      FOLDERS: string;
      DOCS: string;
    };
    DocsViewMode?: {
      LIST: string;
      GRID: string;
    };
    Action: {
      PICKED: string;
      CANCEL: string;
    };
  };
}

interface GapiGlobal {
  load: (api: string, options: { callback: () => void; onerror?: () => void }) => void;
}

let pickerScriptPromise: Promise<void> | null = null;

function loadGooglePickerApi(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Google Picker is only available in a browser environment.'));
  }

  const win = window as unknown as { gapi?: GapiGlobal; google?: GooglePickerGlobal };
  if (win.google?.picker) {
    return Promise.resolve();
  }

  if (pickerScriptPromise) {
    return pickerScriptPromise;
  }

  pickerScriptPromise = new Promise<void>((resolve, reject) => {
    const loadPickerModule = () => {
      const gapi = (window as unknown as { gapi?: GapiGlobal }).gapi;
      if (!gapi) {
        pickerScriptPromise = null;
        reject(new Error('Google API loader did not initialize.'));
        return;
      }
      gapi.load('picker', {
        callback: () => resolve(),
        onerror: () => {
          pickerScriptPromise = null;
          reject(new Error('Failed to load Google Picker module.'));
        },
      });
    };

    if (win.gapi) {
      loadPickerModule();
      return;
    }

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://apis.google.com/js/api.js"]'
    );
    if (existingScript) {
      existingScript.addEventListener('load', loadPickerModule, { once: true });
      existingScript.addEventListener(
        'error',
        () => {
          pickerScriptPromise = null;
          reject(new Error('Unable to load Google API script.'));
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.defer = true;
    script.onload = loadPickerModule;
    script.onerror = () => {
      pickerScriptPromise = null;
      reject(new Error('Network error while loading Google Picker script.'));
    };
    document.head.appendChild(script);
  });

  return pickerScriptPromise;
}

export type GooglePickerFolderResult =
  | { picked: true; folderId: string; folderName: string }
  | { picked: false; cancelled: boolean; error?: string };

/**
 * Opens Google Picker restricted strictly to Google Drive folders so the owner
 * explicitly authorizes their personal music destination folder for SONORA (`drive.file`).
 */
export async function openGoogleDriveFolderPicker(
  accessToken: string
): Promise<GooglePickerFolderResult> {
  if (!accessToken || !accessToken.trim()) {
    return {
      picked: false,
      cancelled: false,
      error: 'Active Google OAuth access token is required to open Google Picker.',
    };
  }

  try {
    await loadGooglePickerApi();
  } catch (err) {
    return {
      picked: false,
      cancelled: false,
      error:
        err instanceof Error
          ? err.message
          : 'Could not load Google Picker. You can still browse folders below.',
    };
  }

  const googleGlobal = (window as unknown as { google?: GooglePickerGlobal }).google;
  if (!googleGlobal?.picker) {
    return {
      picked: false,
      cancelled: false,
      error: 'Google Picker library is unavailable in this browser.',
    };
  }

  const pickerApi = googleGlobal.picker;

  return new Promise<GooglePickerFolderResult>((resolve) => {
    const pickerOrigin =
      window.location.ancestorOrigins && window.location.ancestorOrigins.length > 0
        ? window.location.ancestorOrigins[window.location.ancestorOrigins.length - 1]
        : window.location.origin;

    const folderView = new pickerApi.DocsView(pickerApi.ViewId.FOLDERS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(true)
      .setMimeTypes('application/vnd.google-apps.folder');

    if (folderView.setMode && pickerApi.DocsViewMode?.LIST) {
      folderView.setMode(pickerApi.DocsViewMode.LIST);
    }

    const picker = new pickerApi.PickerBuilder()
      .setTitle('Select & Authorize Your SONORA Music Folder')
      .addView(folderView)
      .setOAuthToken(accessToken)
      .setOrigin(pickerOrigin)
      .setCallback((data: GooglePickerCallbackData) => {
        if (data.action === pickerApi.Action.PICKED && data.docs && data.docs.length > 0) {
          const picked = data.docs[0];
          resolve({
            picked: true,
            folderId: picked.id,
            folderName: picked.name || 'Selected Music Folder',
          });
        } else if (data.action === pickerApi.Action.CANCEL) {
          resolve({ picked: false, cancelled: true });
        }
      })
      .build();

    picker.setVisible(true);
  });
}

#include <windows.h>
#include <objbase.h>
#include <new>
#include <string>
#include "../third_party/webview/webview.h"

// WebView2Settings3 adds two methods after Settings2's user-agent pair.
// Declare only this newer interface so the minimal SDK header can remain small.
struct LiminalWebViewSettings3 : ICoreWebView2Settings {
  virtual HRESULT STDMETHODCALLTYPE get_UserAgent(LPWSTR *value) = 0;
  virtual HRESULT STDMETHODCALLTYPE put_UserAgent(LPCWSTR value) = 0;
  virtual HRESULT STDMETHODCALLTYPE get_AreBrowserAcceleratorKeysEnabled(BOOL *value) = 0;
  virtual HRESULT STDMETHODCALLTYPE put_AreBrowserAcceleratorKeysEnabled(BOOL value) = 0;
};
static const IID IID_LiminalWebViewSettings3 = {
  0xfdb5ab74, 0xaf33, 0x4854, {0x84, 0xf0, 0x0a, 0x63, 0x1d, 0xeb, 0x5e, 0xba}
};

static bool configure_game_keys(webview_t window) {
  auto *controller = static_cast<ICoreWebView2Controller *>(
      webview_get_native_handle(window, WEBVIEW_NATIVE_HANDLE_KIND_BROWSER_CONTROLLER));
  if (!controller) return false;
  ICoreWebView2 *browser = nullptr;
  if (FAILED(controller->get_CoreWebView2(&browser)) || !browser) return false;
  ICoreWebView2Settings *settings = nullptr;
  HRESULT hr = browser->get_Settings(&settings);
  browser->Release();
  if (FAILED(hr) || !settings) return false;
  settings->put_AreDefaultContextMenusEnabled(FALSE);
  settings->put_IsZoomControlEnabled(FALSE);
  LiminalWebViewSettings3 *gameSettings = nullptr;
  hr = settings->QueryInterface(IID_LiminalWebViewSettings3, reinterpret_cast<void **>(&gameSettings));
  settings->Release();
  if (FAILED(hr) || !gameSettings) return false;
  hr = gameSettings->put_AreBrowserAcceleratorKeysEnabled(FALSE);
  gameSettings->Release();
  return SUCCEEDED(hr);
}

static DWORD WINAPI game_window_thread(void *parameter) {
  std::string *url = static_cast<std::string *>(parameter);
  webview_t window = webview_create(0, nullptr);
  if (!window) {
    MessageBoxW(nullptr, L"Не удалось создать игровое окно. Установите или обновите Microsoft Edge WebView2 Runtime и запустите игру снова.", L"Библиотека Снов", MB_OK | MB_ICONERROR);
    delete url;
    return 1;
  }
  if (!configure_game_keys(window)) {
    MessageBoxW(nullptr, L"Не удалось отключить браузерные сочетания клавиш. Обновите Microsoft Edge WebView2 Runtime.", L"Библиотека Снов", MB_OK | MB_ICONERROR);
    webview_destroy(window);
    delete url;
    return 1;
  }
  webview_set_title(window, "Библиотека Снов");
  webview_set_size(window, 1600, 920, WEBVIEW_HINT_NONE);
  webview_navigate(window, url->c_str());
  delete url;
  webview_run(window);
  webview_destroy(window);
  return 0;
}

extern "C" HANDLE start_game_window(const char *url) {
  std::string *copy = new (std::nothrow) std::string(url);
  if (!copy) return nullptr;
  HANDLE thread = CreateThread(nullptr, 0, game_window_thread, copy, 0, nullptr);
  if (!thread) delete copy;
  return thread;
}

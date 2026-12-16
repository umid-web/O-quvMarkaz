import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:webview_flutter/webview_flutter.dart' as wf;
import 'package:webview_windows/webview_windows.dart' as ww;

import 'connection_view.dart';
import 'server_link.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const UmidjonOquvMarkazApp());
}

class UmidjonOquvMarkazApp extends StatefulWidget {
  const UmidjonOquvMarkazApp({super.key});

  @override
  State<UmidjonOquvMarkazApp> createState() => _UmidjonOquvMarkazAppState();
}

class _UmidjonOquvMarkazAppState extends State<UmidjonOquvMarkazApp> {
  ThemeMode _themeMode = ThemeMode.dark;

  static ThemeData _theme(Brightness brightness) {
    final dark = brightness == Brightness.dark;
    final colors =
        ColorScheme.fromSeed(
          seedColor: const Color(0xFF2872E8),
          brightness: brightness,
        ).copyWith(
          surface: dark ? const Color(0xFF1A222E) : const Color(0xFFE3E8EC),
          outlineVariant: dark
              ? const Color(0xFF303B4B)
              : const Color(0xFFC2CCD6),
        );
    return ThemeData(
      useMaterial3: true,
      colorScheme: colors,
      scaffoldBackgroundColor: dark
          ? const Color(0xFF10151D)
          : const Color(0xFFF3F6FA),
      cardTheme: CardThemeData(
        color: dark ? const Color(0xFF1A222E) : const Color(0xFFFFFFFF),
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(20),
          side: BorderSide(color: colors.outlineVariant),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: dark ? const Color(0xFF151C26) : const Color(0xFFF8FAFC),
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: appName,
      debugShowCheckedModeBanner: false,
      theme: _theme(Brightness.light),
      darkTheme: _theme(Brightness.dark),
      themeMode: _themeMode,
      builder: (context, child) {
        final theme = Theme.of(context);
        final dark = theme.brightness == Brightness.dark;
        final overlay = dark
            ? SystemUiOverlayStyle.light
            : SystemUiOverlayStyle.dark;
        return AnnotatedRegion<SystemUiOverlayStyle>(
          value: overlay.copyWith(
            systemNavigationBarColor: theme.scaffoldBackgroundColor,
            systemNavigationBarIconBrightness: dark
                ? Brightness.light
                : Brightness.dark,
            systemNavigationBarContrastEnforced: false,
          ),
          child: child!,
        );
      },
      home: CrmShellPage(
        onThemeChanged: (mode) {
          if (_themeMode != mode) setState(() => _themeMode = mode);
        },
      ),
    );
  }
}

class CrmShellPage extends StatefulWidget {
  const CrmShellPage({super.key, required this.onThemeChanged});

  final ValueChanged<ThemeMode> onThemeChanged;

  @override
  State<CrmShellPage> createState() => _CrmShellPageState();
}

class _CrmShellPageState extends State<CrmShellPage> {
  static const _prefBackendUrlKey = 'backend_url';
  static const _prefActiveBackendUrlKey = 'active_backend_url';
  // Optional build-time folder; normally start.bat registers one.
  // Only a PC that has such a folder runs the server;
  // every other PC and phone connects to it over the network.
  static const _serverDir = String.fromEnvironment('SERVER_DIR');

  LocalProxyServer? _proxyServer;
  wf.WebViewController? _androidController;
  ww.WebviewController? _windowsController;
  StreamSubscription<dynamic>? _windowsMessages;

  bool _loading = false;
  String _status = 'Dastur yuklanmoqda...';
  String? _error;
  String _backendUrl = '';
  Timer? _retryTimer;
  bool _autoRetry = false;
  bool _settingsOpen = false;

  @override
  void initState() {
    super.initState();
    _initAll();
  }

  @override
  void dispose() {
    _retryTimer?.cancel();
    _windowsMessages?.cancel();
    _windowsController?.dispose();
    _proxyServer?.stop();
    super.dispose();
  }

  void _setStatus(String text) {
    if (mounted) setState(() => _status = text);
  }

  void _onWebMessage(dynamic message) {
    if (!mounted) return;
    switch (message) {
      case 'educontrol-theme:light':
        widget.onThemeChanged(ThemeMode.light);
      case 'educontrol-theme:dark':
        widget.onThemeChanged(ThemeMode.dark);
    }
  }

  /// Returns null once a server is selected, otherwise why it failed.
  Future<String?> _connect(SharedPreferences prefs, String? saved) async {
    final serverDir = Platform.isWindows
        ? LocalBackend.findDir(_serverDir)
        : null;
    final localUrl = serverDir == null
        ? localServerUrl
        : await LocalBackend.configuredUrl(serverDir);
    if (!mounted) return null;

    if (saved != null && (serverDir == null || saved != localUrl)) {
      _backendUrl = saved;
      _setStatus('Serverga ulanilmoqda...');
      if (await isServerAlive(saved, timeout: const Duration(seconds: 25))) {
        return null;
      }
      _autoRetry = true;
      return "Saqlangan serverga ulanib bo'lmadi ($saved). "
          "Server yoqilganini va manzilini tekshiring.";
    }

    if (Platform.isWindows) {
      _setStatus('Mahalliy server tekshirilmoqda...');
      final localAlive = await isServerAlive(
        localUrl,
        timeout: const Duration(seconds: 2),
      );
      if (!mounted) return null;
      if (localAlive) {
        _backendUrl = localUrl;
        return null;
      }
      if (serverDir != null) {
        _backendUrl = localUrl;
        _setStatus('Mahalliy server ishga tushirilmoqda...');
        return LocalBackend.start(serverDir, url: localUrl);
      }
    }

    _setStatus('Bulut serverga ulanilmoqda (Render)...');
    if (await isServerAlive(
      remoteServerUrl,
      timeout: const Duration(seconds: 45),
    )) {
      _backendUrl = remoteServerUrl;
      return null;
    }
    if (!mounted) return null;

    _setStatus("Server Wi-Fi tarmog'idan qidirilmoqda...");
    final found = await discoverServer();
    if (found != null && await _confirmServer(found) && mounted) {
      await _savePreference(prefs, _prefBackendUrlKey, found);
      _backendUrl = found;
      return null;
    }
    // Wi-Fi or the server may still be starting. Do not nag after a refusal.
    _autoRetry = found == null;
    return "Server topilmadi.\n\n"
        "1. Server noutbukida dasturni oching (server o'zi yoqiladi).\n"
        "2. Bu qurilmani o'sha noutbuk bilan bitta Wi-Fi tarmog'iga ulang.\n"
        "3. \"Qayta urinish\" tugmasini bosing yoki server manzilini kiriting.";
  }

  Future<void> _savePreference(
    SharedPreferences prefs,
    String key,
    String value,
  ) async {
    if (!await prefs.setString(key, value)) {
      throw StateError("Server manzilini saqlab bo'lmadi.");
    }
  }

  Future<bool> _confirmServer(String url) async {
    if (!mounted) return false;
    final accepted = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => AlertDialog(
        scrollable: true,
        title: const Text('Server topildi'),
        content: Text(
          "$url\n\nBu sizning o'quv markazingiz serverimi? "
          "Faqat o'zingizning Wi-Fi tarmog'ingizda tasdiqlang.",
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text("Yo'q"),
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Ulanish'),
          ),
        ],
      ),
    );
    return accepted ?? false;
  }

  Future<void> _initAll({String? requestedUrl}) async {
    if (!mounted || _loading || _settingsOpen) return;
    _retryTimer?.cancel();
    _autoRetry = false;
    setState(() {
      _loading = true;
      _status = 'Dastur yuklanmoqda...';
      _error = null;
    });
    String? problem;
    try {
      try {
        await rootBundle.load('assets/web/index.html');
      } on FlutterError {
        throw StateError(
          "Veb fayllar yig'ilmagan. build-apps.ps1 -AssetsOnly buyrug'ini ishga tushiring.",
        );
      }
      final prefs = await SharedPreferences.getInstance();
      if (!mounted) return;
      final saved = normalizeServerUrl(
        prefs.getString(_prefBackendUrlKey) ?? '',
      );
      final previous = prefs.getString(_prefActiveBackendUrlKey) ?? saved;
      if (requestedUrl != null) {
        if (previous != null) {
          await _savePreference(prefs, _prefActiveBackendUrlKey, previous);
        }
        if (requestedUrl.isEmpty) {
          if (!await prefs.remove(_prefBackendUrlKey)) {
            throw StateError("Server sozlamasini saqlab bo'lmadi.");
          }
        } else {
          await _savePreference(prefs, _prefBackendUrlKey, requestedUrl);
        }
      }
      if (!mounted) return;
      final preferred = requestedUrl == '' ? null : requestedUrl ?? saved;
      problem = await _connect(prefs, preferred);
      if (problem == null && mounted) {
        _setStatus('Boshqaruv paneli ochilmoqda...');
        await _openWebView(prefs, previous);
      }
    } on StateError catch (error) {
      problem = '${error.message}';
    } catch (error) {
      problem = 'Ishga tushirishda xatolik yuz berdi.\n$error';
    }
    if (mounted) {
      setState(() {
        _loading = false;
        _error = problem;
      });
      if (problem != null && _autoRetry) {
        _scheduleRetry();
      }
    }
  }

  void _scheduleRetry() {
    _retryTimer?.cancel();
    _retryTimer = Timer(const Duration(seconds: 8), _initAll);
  }

  Future<void> _openWebView(SharedPreferences prefs, String? previous) async {
    if (Platform.isWindows) {
      if (_windowsController == null) {
        if (await ww.WebviewController.getWebViewVersion() == null) {
          throw StateError("Microsoft Edge WebView2 Runtime o'rnatilmagan.");
        }
        if (!mounted) return;
        final ctrl = ww.WebviewController();
        await ctrl.initialize();
        try {
          if (!mounted) return;
          await ctrl.setBackgroundColor(const Color(0xFF11161F));
          await ctrl.setPopupWindowPolicy(ww.WebviewPopupWindowPolicy.deny);
          if (!mounted) return;
          _windowsMessages = ctrl.webMessage.listen(_onWebMessage);
          _windowsController = ctrl;
        } finally {
          if (_windowsController != ctrl) await ctrl.dispose();
        }
      }
    } else {
      if (_androidController == null) {
        final ctrl = wf.WebViewController();
        await ctrl.setJavaScriptMode(wf.JavaScriptMode.unrestricted);
        await ctrl.setBackgroundColor(const Color(0xFF11161F));
        await ctrl.addJavaScriptChannel(
          'EduControlTheme',
          onMessageReceived: (message) => _onWebMessage(message.message),
        );
        _androidController = ctrl;
      }
    }
    if (!mounted) return;

    final oldProxy = _proxyServer;
    if (oldProxy?.backendUrl != _backendUrl) {
      final proxy = LocalProxyServer(
        backendUrl: _backendUrl,
        loadAsset: (path) async {
          final data = await rootBundle.load('assets/web/$path');
          return data.buffer.asUint8List(
            data.offsetInBytes,
            data.lengthInBytes,
          );
        },
      );
      try {
        await proxy.start();
        if (!mounted) return;
        _proxyServer = null;
        await oldProxy?.stop();
        if (!mounted) return;
        if (previous != null && previous != _backendUrl) {
          // WebViews share loopback cookies across ports.
          if (Platform.isWindows) {
            await _windowsController!.clearCookies();
          } else {
            await wf.WebViewCookieManager().clearCookies();
          }
        }
        if (!mounted) return;
        await _savePreference(prefs, _prefActiveBackendUrlKey, _backendUrl);
        if (!mounted) return;
        _proxyServer = proxy;
      } finally {
        if (_proxyServer != proxy) await proxy.stop();
      }
    }

    final url = '${_proxyServer!.origin}/';
    if (Platform.isWindows) {
      await _windowsController!.loadUrl(url);
    } else {
      await _androidController!.loadRequest(Uri.parse(url));
    }
  }

  Future<void> _openServerSettings() async {
    if (_loading || _settingsOpen) return;
    _settingsOpen = true;
    _retryTimer?.cancel();
    final String? saved;
    try {
      saved = await showDialog<String>(
        context: context,
        builder: (context) => ServerSettingsDialog(initialUrl: _backendUrl),
      );
    } finally {
      _settingsOpen = false;
    }
    if (!mounted) return;
    if (saved != null) {
      await _initAll(requestedUrl: saved);
    } else if (_error != null && _autoRetry) {
      _scheduleRetry();
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading || _error != null) {
      return Scaffold(
        body: SafeArea(
          child: ConnectionView(
            status: _status,
            error: _error,
            onRetry: _initAll,
            onSettings: _openServerSettings,
          ),
        ),
      );
    }

    final colors = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(
        toolbarHeight: 56,
        backgroundColor: colors.surface,
        surfaceTintColor: Colors.transparent,
        title: Text(
          appName,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: Theme.of(context).textTheme.titleSmall,
        ),
        shape: Border(bottom: BorderSide(color: colors.outlineVariant)),
        actions: [
          IconButton(
            tooltip: 'Yangilash',
            icon: const Icon(Icons.refresh, size: 20),
            onPressed: _initAll,
          ),
          IconButton(
            tooltip: 'Server sozlamalari',
            icon: const Icon(Icons.settings_outlined, size: 20),
            onPressed: _openServerSettings,
          ),
        ],
      ),
      body: SafeArea(top: false, child: _buildWebView()),
    );
  }

  Widget _buildWebView() {
    final windows = _windowsController;
    if (windows != null) {
      return ww.Webview(windows);
    }
    final android = _androidController;
    if (android != null) {
      return wf.WebViewWidget(controller: android);
    }
    return const SizedBox.shrink();
  }
}

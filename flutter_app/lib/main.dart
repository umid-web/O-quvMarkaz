import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:webview_flutter/webview_flutter.dart' as wf;
import 'package:webview_windows/webview_windows.dart' as ww;

import 'server_link.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const UmidjonOquvMarkazApp());
}

class UmidjonOquvMarkazApp extends StatelessWidget {
  const UmidjonOquvMarkazApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: "Umidjon O'quv Markaz",
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF2872E8),
          brightness: Brightness.light,
        ),
        useMaterial3: true,
      ),
      darkTheme: ThemeData(
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF2872E8),
          brightness: Brightness.dark,
        ),
        useMaterial3: true,
      ),
      home: const CrmShellPage(),
    );
  }
}

class CrmShellPage extends StatefulWidget {
  const CrmShellPage({super.key});

  @override
  State<CrmShellPage> createState() => _CrmShellPageState();
}

class _CrmShellPageState extends State<CrmShellPage> {
  static const _prefBackendUrlKey = 'backend_url';
  // Optional build-time folder; normally start.bat registers one.
  // Only a PC that has such a folder runs the server;
  // every other PC and phone connects to it over the network.
  static const _serverDir = String.fromEnvironment('SERVER_DIR');

  LocalProxyServer? _proxyServer;
  wf.WebViewController? _androidController;
  ww.WebviewController? _windowsController;

  bool _loading = true;
  String _status = 'Dastur yuklanmoqda...';
  String? _error;
  String _backendUrl = '';
  Timer? _retryTimer;
  bool _autoRetry = false;

  @override
  void initState() {
    super.initState();
    _initAll();
  }

  @override
  void dispose() {
    _retryTimer?.cancel();
    _windowsController?.dispose();
    _proxyServer?.stop();
    super.dispose();
  }

  void _setStatus(String text) {
    if (mounted) setState(() => _status = text);
  }

  Future<void> _useServer(String url) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_prefBackendUrlKey, url);
    _backendUrl = url;
    _proxyServer?.backendUrl = url;
  }

  /// Returns null once a server is selected, otherwise why it failed.
  Future<String?> _connect() async {
    final prefs = await SharedPreferences.getInstance();
    final saved = normalizeServerUrl(prefs.getString(_prefBackendUrlKey) ?? '');

    if (saved != null && saved.isNotEmpty) {
      _backendUrl = saved;
      _setStatus('Serverga ulanilmoqda...');
      if (await isServerAlive(_backendUrl, timeout: const Duration(seconds: 25))) {
        await _useServer(_backendUrl);
        return null;
      }
    } else {
      if (Platform.isWindows && await isServerAlive(localServerUrl, timeout: const Duration(seconds: 2))) {
        await _useServer(localServerUrl);
        return null;
      }
      _backendUrl = remoteServerUrl;
      _setStatus("Bulut serverga ulanilmoqda (Render)...");
      if (await isServerAlive(remoteServerUrl, timeout: const Duration(seconds: 45))) {
        await _useServer(remoteServerUrl);
        return null;
      }
    }

    final serverDir = Platform.isWindows
        ? LocalBackend.findDir(_serverDir)
        : null;
    if (serverDir != null) {
      if (!await isServerAlive(localServerUrl)) {
        _setStatus('Server ishga tushirilmoqda...');
        final problem = await LocalBackend.start(serverDir);
        if (problem != null) return problem;
      }
      await _useServer(localServerUrl);
      return null;
    }

    _setStatus("Server Wi-Fi tarmog'idan qidirilmoqda...");
    final found = await discoverServer();
    if (found != null && await _confirmServer(found)) {
      await _useServer(found);
      return null;
    }
    // Wi-Fi or the server may still be starting. Do not nag after a refusal.
    _autoRetry = found == null;
    return "Server topilmadi.\n\n"
        "1. Server noutbukida dasturni oching (server o'zi yoqiladi).\n"
        "2. Bu qurilmani o'sha noutbuk bilan bitta Wi-Fi tarmog'iga ulang.\n"
        "3. \"Qayta urinish\" tugmasini bosing yoki server manzilini kiriting.";
  }

  Future<bool> _confirmServer(String url) async {
    if (!mounted) return false;
    final accepted = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => AlertDialog(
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

  Future<void> _initAll() async {
    _retryTimer?.cancel();
    _autoRetry = false;
    setState(() {
      _loading = true;
      _error = null;
    });
    String? problem;
    try {
      problem = await _connect();
      if (problem == null) {
        if (_proxyServer == null) {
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
          await proxy.start();
          _proxyServer = proxy;
        }
        await _openWebView();
      }
    } catch (e) {
      problem = 'Ishga tushirishda xatolik:\n$e';
    }
    if (mounted) {
      setState(() {
        _loading = false;
        _error = problem;
      });
      if (problem != null && _autoRetry) {
        _retryTimer = Timer(const Duration(seconds: 8), _initAll);
      }
    }
  }

  Future<void> _openWebView() async {
    final url = '${_proxyServer!.origin}/';
    if (Platform.isWindows) {
      var ctrl = _windowsController;
      if (ctrl == null) {
        ctrl = ww.WebviewController();
        await ctrl.initialize();
        await ctrl.setBackgroundColor(const Color(0xFF0F172A));
        await ctrl.setPopupWindowPolicy(ww.WebviewPopupWindowPolicy.deny);
        _windowsController = ctrl;
      }
      await ctrl.loadUrl(url);
    } else {
      final ctrl = _androidController ??= wf.WebViewController()
        ..setJavaScriptMode(wf.JavaScriptMode.unrestricted)
        ..setBackgroundColor(const Color(0xFF0F172A));
      await ctrl.loadRequest(Uri.parse(url));
    }
  }

  Future<void> _openServerSettings() async {
    _retryTimer?.cancel();
    final controller = TextEditingController(text: _backendUrl);
    String? fieldError;
    final saved = await showDialog<String>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          title: const Text('Server manzili'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  "Server noutbukining o'zida: 127.0.0.1\n"
                  "Telefon yoki boshqa kompyuterda: server noutbukining "
                  "IP manzili (masalan: 192.168.1.10)",
                  style: TextStyle(fontSize: 13),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: controller,
                  decoration: InputDecoration(
                    labelText: 'Server manzili',
                    hintText: '192.168.1.10',
                    errorText: fieldError,
                    border: const OutlineInputBorder(),
                  ),
                  keyboardType: TextInputType.url,
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: const Text('Bekor qilish'),
            ),
            FilledButton(
              onPressed: () {
                final url = normalizeServerUrl(controller.text);
                if (url == null) {
                  setDialogState(() => fieldError = "Manzil noto'g'ri");
                } else {
                  Navigator.of(ctx).pop(url);
                }
              },
              child: const Text('Saqlash'),
            ),
          ],
        ),
      ),
    );

    if (saved != null) {
      await _useServer(saved);
      if (mounted) await _initAll();
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        toolbarHeight: 44,
        title: const Text(
          "Umidjon O'quv Markaz",
          style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
        ),
        actions: [
          IconButton(
            tooltip: 'Yangilash',
            icon: const Icon(Icons.refresh, size: 20),
            onPressed: _loading ? null : _initAll,
          ),
          IconButton(
            tooltip: 'Server sozlamalari',
            icon: const Icon(Icons.settings_outlined, size: 20),
            onPressed: _loading ? null : _openServerSettings,
          ),
        ],
      ),
      body: _buildBody(),
    );
  }

  Widget _buildBody() {
    if (_loading) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const CircularProgressIndicator(),
            const SizedBox(height: 12),
            Text(_status),
          ],
        ),
      );
    }

    if (_error != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.error_outline, size: 48, color: Colors.red),
              const SizedBox(height: 12),
              Text(_error!, textAlign: TextAlign.center),
              const SizedBox(height: 16),
              FilledButton.icon(
                onPressed: _initAll,
                icon: const Icon(Icons.refresh),
                label: const Text('Qayta urinish'),
              ),
              const SizedBox(height: 8),
              TextButton.icon(
                onPressed: _openServerSettings,
                icon: const Icon(Icons.settings_outlined),
                label: const Text('Server manzilini kiritish'),
              ),
            ],
          ),
        ),
      );
    }

    if (Platform.isWindows && _windowsController != null) {
      return ww.Webview(_windowsController!);
    }

    if (_androidController != null) {
      return wf.WebViewWidget(controller: _androidController!);
    }

    return const SizedBox.shrink();
  }
}

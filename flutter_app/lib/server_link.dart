import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/foundation.dart' show debugPrint;

const defaultServerPort = 3001;
const localServerUrl = 'http://127.0.0.1:$defaultServerPort';
const remoteServerUrl = 'https://o-quvmarkaz-bfea.onrender.com';

/// Turns what people type ("192.168.1.10", "host:3001/api/") into a base URL.
/// Returns null when the text is not a usable http(s) address.
String? normalizeServerUrl(String input) {
  var text = input.trim();
  if (text.isEmpty) return null;
  if (!text.contains('://')) text = 'http://$text';
  final uri = Uri.tryParse(text);
  if (uri == null || uri.host.isEmpty || uri.userInfo.isNotEmpty) return null;
  if (uri.scheme != 'http' && uri.scheme != 'https') return null;
  final isLocalName =
      InternetAddress.tryParse(uri.host) != null || uri.host == 'localhost';
  final int? port;
  if (uri.hasPort) {
    port = uri.port;
  } else {
    port = uri.scheme == 'http' && isLocalName ? defaultServerPort : null;
  }
  return Uri(scheme: uri.scheme, host: uri.host, port: port).toString();
}

/// True only when an EduControl API answers at [baseUrl].
Future<bool> isServerAlive(
  String baseUrl, {
  Duration timeout = const Duration(seconds: 5),
}) async {
  final client = HttpClient()..connectionTimeout = timeout;
  Future<bool> check() async {
    final req = await client.getUrl(Uri.parse('$baseUrl/api/health'));
    final res = await req.close();
    final body = await utf8.decodeStream(res);
    if (res.statusCode != 200) return false;
    final data = jsonDecode(body);
    return data is Map && data['status'] == 'ok' && data['time'] is String;
  }

  try {
    return await check().timeout(timeout);
  } catch (_) {
    return false;
  } finally {
    client.close(force: true);
  }
}

bool _isPrivate(List<int> ip) =>
    ip[0] == 10 ||
    (ip[0] == 192 && ip[1] == 168) ||
    (ip[0] == 172 && ip[1] >= 16 && ip[1] <= 31);

/// Looks for the server on every /24 network this device is connected to.
Future<String?> discoverServer({int port = defaultServerPort}) async {
  final hosts = <String>{};
  try {
    final interfaces = await NetworkInterface.list(
      type: InternetAddressType.IPv4,
    );
    for (final interface in interfaces) {
      for (final address in interface.addresses) {
        final ip = address.rawAddress;
        if (!_isPrivate(ip)) continue;
        for (var i = 1; i < 255; i++) {
          hosts.add('${ip[0]}.${ip[1]}.${ip[2]}.$i');
        }
      }
    }
  } catch (_) {
    return null;
  }

  final errors = <String, int>{};
  Future<String?> probe(String host, Duration timeout) async {
    try {
      final socket = await Socket.connect(host, port, timeout: timeout);
      socket.destroy();
    } on SocketException catch (e) {
      errors.update('${e.osError?.errorCode}', (n) => n + 1, ifAbsent: () => 1);
      return null;
    } catch (_) {
      return null;
    }
    final url = 'http://$host:$port';
    final alive = await isServerAlive(url, timeout: const Duration(seconds: 6));
    return alive ? url : null;
  }

  // A slow phone can miss the quick pass, so look again more patiently.
  final queue = hosts.toList();
  // Printed so that a failed search can be explained from the device log.
  debugPrint('discovery: ${queue.length} hosts');
  for (final (size, ms) in const [(64, 1200), (32, 3000)]) {
    for (var i = 0; i < queue.length; i += size) {
      final batch = queue
          .skip(i)
          .take(size)
          .map((host) => probe(host, Duration(milliseconds: ms)));
      for (final found in await Future.wait(batch)) {
        if (found != null) return found;
      }
    }
  }
  debugPrint('discovery: nothing found, errors $errors');
  return null;
}

/// Starts the Node backend from the project folder (server PC only).
/// The process is detached so phones stay connected after the window closes.
class LocalBackend {
  static bool existsIn(String dir) =>
      dir.isNotEmpty && File('$dir/Back-end/index.js').existsSync();

  /// The folder registered by start.bat, else [builtIn]; null when neither exists.
  static String? findDir(String builtIn, {String? localAppData}) {
    final base = localAppData ?? Platform.environment['LOCALAPPDATA'] ?? '';
    var registered = '';
    try {
      registered = File(
        '$base/UmidjonOquvMarkaz/server_dir.txt',
      ).readAsStringSync().trim();
    } on FileSystemException {
      // start.bat has not been run on this PC.
    }
    for (final dir in [registered, builtIn]) {
      if (existsIn(dir)) return dir;
    }
    return null;
  }

  /// Returns null on success, otherwise a message for the user.
  static Future<String?> start(String dir) async {
    if (!Directory('$dir/node_modules').existsSync()) {
      return 'Server paketlari o\'rnatilmagan. Loyiha papkasida "npm ci" '
          'buyrug\'ini bajaring:\n$dir';
    }
    final programFiles = Platform.environment['ProgramFiles'] ?? '';
    final installed = '$programFiles\\nodejs\\node.exe';
    final node = File(installed).existsSync() ? installed : 'node';
    try {
      await Process.start(
        node,
        ['--env-file-if-exists=Back-end/.env', 'Back-end/index.js'],
        workingDirectory: dir,
        // Phones connect over Wi-Fi; this overrides a loopback-only .env.
        environment: {'API_HOST': '0.0.0.0'},
        mode: ProcessStartMode.detached,
      );
    } on ProcessException {
      return "Node.js topilmadi. Node.js 24 yoki undan yangisini o'rnating.";
    }
    for (var i = 0; i < 40; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 500));
      final alive = await isServerAlive(
        localServerUrl,
        timeout: const Duration(seconds: 2),
      );
      if (alive) return null;
    }
    return 'Server ishga tushmadi. Sababini ko\'rish uchun loyiha papkasida '
        '"npm ci", keyin "npm start" buyrug\'ini bajaring:\n$dir';
  }
}

typedef AssetLoader = Future<List<int>> Function(String path);

/// Serves the bundled web app on loopback and forwards /api to the server.
class LocalProxyServer {
  LocalProxyServer({required this.backendUrl, required this.loadAsset});

  // A fixed port keeps the web origin (and therefore localStorage) stable.
  static const preferredPort = 47831;

  String backendUrl;
  final AssetLoader loadAsset;
  HttpServer? _server;

  // The API closes idle sockets after 5 s; drop ours sooner so that a reused
  // connection never fails with a false "cannot connect" error.
  final HttpClient _httpClient = HttpClient()
    ..connectionTimeout = const Duration(seconds: 25)
    ..idleTimeout = const Duration(seconds: 3)
    ..autoUncompress = false;

  int get port => _server?.port ?? 0;
  String get origin => 'http://127.0.0.1:$port';

  Future<void> start({int port = preferredPort}) async {
    try {
      _server = await HttpServer.bind(InternetAddress.loopbackIPv4, port);
    } on SocketException {
      _server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    }
    _server!.listen((request) async {
      try {
        final path = request.uri.path;
        if (path == '/api' || path.startsWith('/api/')) {
          await _proxyApi(request);
        } else {
          await _serveAsset(request);
        }
      } catch (_) {
        // The page went away mid-response; nothing is left to answer.
      }
    });
  }

  Future<void> stop() async {
    _httpClient.close(force: true);
    await _server?.close(force: true);
    _server = null;
  }

  static const _hopByHop = {
    'connection',
    'keep-alive',
    'proxy-connection',
    'transfer-encoding',
    'upgrade',
    'te',
    'trailer',
  };

  Future<void> _sendError(
    HttpRequest req,
    int status,
    String code,
    String message,
  ) async {
    req.response.statusCode = status;
    req.response.headers.contentType = ContentType.json;
    req.response.write(jsonEncode({'error': code, 'message': message}));
    await req.response.close();
  }

  Future<void> _proxyApi(HttpRequest req) async {
    final requestOrigin = req.headers.value('origin');
    if ((requestOrigin != null && requestOrigin != origin) ||
        req.headers.value('host') != '127.0.0.1:$port') {
      return _sendError(
        req,
        HttpStatus.forbidden,
        'origin_denied',
        "So'rov manbasiga ruxsat yo'q.",
      );
    }

    final HttpClientResponse upstream;
    try {
      final builder = BytesBuilder(copy: false);
      await req.forEach(builder.add);
      final body = builder.takeBytes();
      final query = req.uri.hasQuery ? '?${req.uri.query}' : '';
      final target = Uri.parse('$backendUrl${req.uri.path}$query');
      final out = await _httpClient.openUrl(req.method, target);
      out.followRedirects = false;
      req.headers.forEach((name, values) {
        final lower = name.toLowerCase();
        // Origin was verified above. The server only knows its own web
        // origins, so forwarding ours would be rejected as origin_denied.
        if (_hopByHop.contains(lower) ||
            lower == 'host' ||
            lower == 'content-length' ||
            lower == 'origin' ||
            lower == 'referer' ||
            lower == 'sec-fetch-site') {
          return;
        }
        out.headers.set(name, values);
      });
      out.contentLength = body.length;
      if (body.isNotEmpty) out.add(body);
      upstream = await out.close();
    } catch (_) {
      return _sendError(
        req,
        HttpStatus.badGateway,
        'backend_unreachable',
        "Serverga ulanib bo'lmadi ($backendUrl). "
            'Server yoqilganini va manzilini tekshiring.',
      );
    }

    final res = req.response..statusCode = upstream.statusCode;
    upstream.headers.forEach((name, values) {
      final lower = name.toLowerCase();
      if (_hopByHop.contains(lower) || lower == 'content-length') return;
      if (lower != 'set-cookie') {
        res.headers.set(name, values);
        return;
      }
      // The WebView talks plain HTTP to loopback, so it must be able to store
      // cookies that an HTTPS server marks as Secure.
      for (final value in values) {
        res.headers.add(
          name,
          value
              .replaceAll(RegExp(r';\s*Secure', caseSensitive: false), '')
              .replaceAll(
                RegExp(r';\s*SameSite=None', caseSensitive: false),
                '; SameSite=Lax',
              ),
        );
      }
    });
    await upstream.pipe(res);
  }

  Future<void> _serveAsset(HttpRequest req) async {
    var path = req.uri.path;
    path = path == '/' ? 'index.html' : path.substring(1);
    List<int> data;
    try {
      data = await loadAsset(path);
    } catch (_) {
      try {
        // Client-side React Router routes all render index.html.
        path = 'index.html';
        data = await loadAsset(path);
      } catch (_) {
        req.response.statusCode = HttpStatus.notFound;
        await req.response.close();
        return;
      }
    }
    req.response.headers
      ..contentType = _mimeTypeFor(path)
      // The port is stable across app updates; never show a stale page.
      ..set('cache-control', 'no-cache');
    req.response.add(data);
    await req.response.close();
  }

  static ContentType _mimeTypeFor(String path) {
    return switch (path.toLowerCase().split('.').last) {
      'html' => ContentType.html,
      'js' ||
      'mjs' => ContentType('application', 'javascript', charset: 'utf-8'),
      'css' => ContentType('text', 'css', charset: 'utf-8'),
      'svg' => ContentType('image', 'svg+xml'),
      'json' => ContentType.json,
      'png' => ContentType('image', 'png'),
      'jpg' || 'jpeg' => ContentType('image', 'jpeg'),
      'webp' => ContentType('image', 'webp'),
      'woff2' => ContentType('font', 'woff2'),
      _ => ContentType.binary,
    };
  }
}

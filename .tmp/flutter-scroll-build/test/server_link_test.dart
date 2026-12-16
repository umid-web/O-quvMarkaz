import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:umidjon_oquv_markaz/server_link.dart';

void main() {
  test('normalizes typed server addresses', () {
    expect(normalizeServerUrl('192.168.1.10'), 'http://192.168.1.10:3001');
    expect(
      normalizeServerUrl(' http://10.0.0.5:4000/api/ '),
      'http://10.0.0.5:4000',
    );
    expect(
      normalizeServerUrl('https://edu.example.com/'),
      'https://edu.example.com',
    );
    expect(normalizeServerUrl('localhost:80'), 'http://localhost:80');
    expect(normalizeServerUrl('http://localhost:80/'), 'http://localhost:80');
    expect(normalizeServerUrl('::1'), 'http://[::1]:3001');
    expect(normalizeServerUrl('localhost:65536'), isNull);
    expect(normalizeServerUrl('local host'), isNull);
    expect(normalizeServerUrl(''), null);
    expect(normalizeServerUrl('ftp://x'), null);
  });

  group('proxy', () {
    late HttpServer backend;
    late LocalProxyServer proxy;
    late HttpClient client;
    HttpHeaders? seen;
    String? seenBody;
    Uri? seenUri;

    setUp(() async {
      client = HttpClient();
      backend = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      backend.listen((req) async {
        seen = req.headers;
        seenUri = req.uri;
        seenBody = await utf8.decodeStream(req);
        req.response.headers
          ..contentType = ContentType.json
          ..add('set-cookie', 's=1; Path=/; HttpOnly; SameSite=None; Secure');
        req.response.write('{"status":"ok","time":"now"}');
        await req.response.close();
      });
      proxy = LocalProxyServer(
        backendUrl: 'http://127.0.0.1:${backend.port}',
        loadAsset: (path) async => path == 'index.html'
            ? utf8.encode('<html>')
            : throw Exception('missing'),
      );
      await proxy.start(port: 0);
    });
    tearDown(() async {
      client.close(force: true);
      await proxy.stop();
      await backend.close(force: true);
    });

    Future<HttpClientResponse> post(String origin) async {
      final req = await client.postUrl(
        Uri.parse('${proxy.origin}/api/auth/login?q=a%2Fb'),
      );
      req.headers
        ..set('origin', origin)
        ..contentType = ContentType.json;
      req.write('{"a":1}');
      return req.close();
    }

    test('forwards app requests without the local origin', () async {
      final res = await post(proxy.origin);
      expect(res.statusCode, 200);
      expect(seen!.value('origin'), null);
      expect(seenBody, '{"a":1}');
      expect(res.headers['set-cookie'], [
        's=1; Path=/; HttpOnly; SameSite=Lax',
      ]);
      await res.drain<void>();
    });

    test(
      'forwards a chunked request and preserves the encoded query',
      () async {
        final req = await client.postUrl(
          Uri.parse('${proxy.origin}/api/storage?q=a%2Fb'),
        );
        req.headers.chunkedTransferEncoding = true;
        req.write('{"key":"value"}');
        final res = await req.close();
        expect(res.statusCode, HttpStatus.ok);
        expect(seenUri!.query, 'q=a%2Fb');
        expect(seenBody, '{"key":"value"}');
        await res.drain<void>();
      },
    );

    test('rejects other origins', () async {
      final res = await post('https://evil.example');
      expect(res.statusCode, 403);
      await res.drain<void>();
    });

    test('reports an unreachable server', () async {
      await backend.close(force: true);
      final res = await post(proxy.origin);
      expect(res.statusCode, 502);
      final body = jsonDecode(await utf8.decodeStream(res)) as Map;
      expect(body['message'], contains("Serverga ulanib bo'lmadi"));
    });

    test('serves index.html for client routes', () async {
      final res = await (await client.getUrl(
        Uri.parse('${proxy.origin}/students'),
      )).close();
      expect(await utf8.decodeStream(res), '<html>');
    });

    test('returns 404 for a missing static asset', () async {
      final res = await (await client.getUrl(
        Uri.parse('${proxy.origin}/assets/missing.js'),
      )).close();
      expect(res.statusCode, HttpStatus.notFound);
      await res.drain<void>();
    });

    test('serves only headers for HEAD on a client route', () async {
      final res = await (await client.headUrl(
        Uri.parse('${proxy.origin}/students'),
      )).close();
      expect(res.statusCode, HttpStatus.ok);
      expect(res.headers.contentType?.mimeType, 'text/html');
      expect(await utf8.decodeStream(res), isEmpty);
    });

    test('recognises a live server', () async {
      expect(await isServerAlive(proxy.backendUrl), true);
      await backend.close(force: true);
      expect(await isServerAlive(proxy.backendUrl), false);
    });
  });

  test('server folder registered by start.bat wins over the built-in one', () {
    final base = Directory.systemTemp.createTempSync('server_dir');
    addTearDown(() => base.deleteSync(recursive: true));
    String project(String name) {
      File('${base.path}/$name/Back-end/index.js').createSync(recursive: true);
      return '${base.path}/$name';
    }

    final builtIn = project('a');
    final registered = project('b');
    String? find(String dir) =>
        LocalBackend.findDir(dir, localAppData: base.path);
    expect(find(builtIn), builtIn);
    expect(find('${base.path}/missing'), isNull);
    final file = File('${base.path}/UmidjonOquvMarkaz/server_dir.txt')
      ..createSync(recursive: true);
    file.writeAsStringSync(registered);
    expect(find(builtIn), registered);
    file.writeAsStringSync('${base.path}/missing');
    expect(find(builtIn), builtIn);
  });
}

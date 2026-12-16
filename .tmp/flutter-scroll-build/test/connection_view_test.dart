import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:umidjon_oquv_markaz/connection_view.dart';

void main() {
  testWidgets('Connection actions fit a short screen with large text', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(320, 240));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    var retries = 0;
    var settingsOpened = false;

    await tester.pumpWidget(
      MaterialApp(
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context)
              .copyWith(textScaler: TextScaler.linear(1.6)),
          child: child!,
        ),
        home: Scaffold(
          body: ConnectionView(
            status: 'Serverga ulanilmoqda...',
            error:
                'Server topilmadi.\n\n'
                'Server kompyuteri yoqilganini tekshiring.\n'
                "Qurilmalarni bitta Wi-Fi tarmog'iga ulang.",
            onRetry: () => retries++,
            onSettings: () => settingsOpened = true,
          ),
        ),
      ),
    );

    final retry = find.text('Qayta urinish');
    final settings = find.text('Server sozlamalari');
    await tester.ensureVisible(retry);
    await tester.tap(retry);
    await tester.ensureVisible(settings);
    await tester.tap(settings);

    expect(retries, 1);
    expect(settingsOpened, isTrue);
    expect(tester.takeException(), isNull);
  });

  testWidgets('Server dialog validates and submits from the keyboard', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(320, 280));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    String? result;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () async {
                result = await showDialog<String>(
                  context: context,
                  builder: (_) => const ServerSettingsDialog(initialUrl: ''),
                );
              },
              child: const Text('Open'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Saqlash'));
    await tester.pumpAndSettle();
    expect(find.text('Server manzilini tekshiring'), findsOneWidget);
    expect(result, isNull);

    await tester.enterText(find.byType(TextFormField), '192.168.1.10');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle();
    expect(result, 'http://192.168.1.10:3001');
    expect(tester.takeException(), isNull);
  });
}

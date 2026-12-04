import 'package:flutter/material.dart';

import 'server_link.dart';

const appName = "Umidjon O'quv Markaz";

class ConnectionView extends StatelessWidget {
  const ConnectionView({
    super.key,
    required this.status,
    required this.error,
    required this.onRetry,
    required this.onSettings,
  });

  final String status;
  final String? error;
  final VoidCallback onRetry;
  final VoidCallback onSettings;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final problem = error;
    final isError = problem != null;

    return LayoutBuilder(
      builder: (context, constraints) {
        final compact = constraints.maxWidth < 380;
        return SingleChildScrollView(
          padding: EdgeInsets.all(compact ? 12 : 24),
          child: ConstrainedBox(
            constraints: BoxConstraints(
              minHeight: (constraints.maxHeight - (compact ? 24 : 48)).clamp(
                0.0,
                double.infinity,
              ),
            ),
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 464),
                child: Card.outlined(
                  margin: EdgeInsets.zero,
                  clipBehavior: Clip.antiAlias,
                  child: Padding(
                    padding: EdgeInsets.all(compact ? 20 : 28),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Row(
                          children: [
                            Container(
                              width: 48,
                              height: 48,
                              decoration: BoxDecoration(
                                color: colors.primaryContainer,
                                borderRadius: BorderRadius.circular(16),
                              ),
                              alignment: Alignment.center,
                              child: Icon(
                                Icons.school_rounded,
                                size: 25,
                                color: colors.onPrimaryContainer,
                              ),
                            ),
                            const SizedBox(width: 14),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    appName,
                                    style: theme.textTheme.titleMedium?.copyWith(
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                  const SizedBox(height: 2),
                                  Text(
                                    'Boshqaruv tizimi',
                                    style: theme.textTheme.bodySmall?.copyWith(
                                      color: colors.onSurfaceVariant,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 28),
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Padding(
                              padding: const EdgeInsets.only(top: 2),
                              child: Icon(
                                isError
                                    ? Icons.wifi_off_rounded
                                    : Icons.sync_rounded,
                                color: isError ? colors.error : colors.primary,
                                size: 22,
                              ),
                            ),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    isError ? 'Ulanishda muammo' : 'Ulanilmoqda',
                                    style: theme.textTheme.titleMedium?.copyWith(
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                  const SizedBox(height: 6),
                                  Semantics(
                                    liveRegion: true,
                                    child: Text(
                                      problem ?? status,
                                      style: theme.textTheme.bodyMedium?.copyWith(
                                        color: colors.onSurfaceVariant,
                                        height: 1.5,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                        if (!isError) ...[
                          const SizedBox(height: 22),
                          LinearProgressIndicator(
                            minHeight: 4,
                            borderRadius: BorderRadius.circular(8),
                          ),
                          const SizedBox(height: 10),
                          Text(
                            'Server tekshirilmoqda. Bu biroz vaqt olishi mumkin.',
                            style: theme.textTheme.bodySmall?.copyWith(
                              color: colors.onSurfaceVariant,
                            ),
                          ),
                        ] else ...[
                          const SizedBox(height: 24),
                          FilledButton.icon(
                            onPressed: onRetry,
                            icon: const Icon(Icons.refresh_rounded),
                            label: const Text('Qayta urinish'),
                          ),
                          const SizedBox(height: 10),
                          OutlinedButton.icon(
                            onPressed: onSettings,
                            icon: const Icon(Icons.tune_rounded),
                            label: const Text('Server sozlamalari'),
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

class ServerSettingsDialog extends StatefulWidget {
  const ServerSettingsDialog({super.key, required this.initialUrl});

  final String initialUrl;

  @override
  State<ServerSettingsDialog> createState() => _ServerSettingsDialogState();
}

class _ServerSettingsDialogState extends State<ServerSettingsDialog> {
  final _form = GlobalKey<FormState>();
  String? _normalizedUrl;

  void _save() {
    if (_form.currentState!.validate()) {
      Navigator.of(context).pop(_normalizedUrl);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;

    return AlertDialog(
      scrollable: true,
      insetPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      constraints: const BoxConstraints(maxWidth: 448),
      icon: Icon(Icons.dns_outlined, color: colors.primary),
      title: const Text('Server sozlamalari'),
      content: Form(
        key: _form,
        autovalidateMode: AutovalidateMode.onUserInteractionIfError,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              'Ilova ulanadigan server manzilini kiriting.',
              style: textTheme.bodyMedium,
            ),
            const SizedBox(height: 12),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: colors.surfaceContainerHighest.withValues(alpha: 0.55),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Text(
                'Shu kompyuterda: 127.0.0.1\n'
                'Boshqa qurilmada: server IP manzili yoki HTTPS manzili',
                style: textTheme.bodySmall?.copyWith(height: 1.5),
              ),
            ),
            const SizedBox(height: 18),
            TextFormField(
              initialValue: widget.initialUrl,
              decoration: const InputDecoration(
                labelText: 'Server manzili',
                hintText: '192.168.1.10',
                helperText: "Port ko'rsatilmasa, 3001 porti ishlatiladi",
                prefixIcon: Icon(Icons.link_rounded),
                border: OutlineInputBorder(),
              ),
              keyboardType: TextInputType.url,
              textInputAction: TextInputAction.done,
              autocorrect: false,
              enableSuggestions: false,
              validator: (input) {
                _normalizedUrl = normalizeServerUrl(input ?? '');
                return _normalizedUrl == null
                    ? 'Server manzilini tekshiring'
                    : null;
              },
              onFieldSubmitted: (_) => _save(),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(''),
          child: const Text('Avtomatik ulanish'),
        ),
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('Bekor qilish'),
        ),
        FilledButton(onPressed: _save, child: const Text('Saqlash')),
      ],
    );
  }
}

import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;

const lavender = Color(0xFFB9A7FF);
const navy = Color(0xFF11101A);
const surface = Color(0xFF1C1A2A);
const muted = Color(0xFF9C98AD);
const green = Color(0xFF68D391);
const red = Color(0xFFFF7D8A);
const baseUrl = String.fromEnvironment('BUCKETS_BASE_URL');

class McpClient {
  McpClient(this.token);
  final String token;
  Future<dynamic> call(
    String name, [
    Map<String, dynamic> args = const {},
  ]) async {
    final response = await http.post(
      Uri.parse('$baseUrl/api/mcp'),
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer $token',
      },
      body: jsonEncode({
        'jsonrpc': '2.0',
        'method': 'tools/call',
        'params': {'name': name, 'arguments': args},
        'id': DateTime.now().millisecondsSinceEpoch,
      }),
    );
    if (response.statusCode != 200) {
      throw Exception('MCP respondió ${response.statusCode}');
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    if (body['error'] != null || body['result']?['isError'] == true) {
      throw Exception(body['error'] ?? body['result']['content'][0]['text']);
    }
    return jsonDecode(body['result']['content'][0]['text'] as String);
  }
}

class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
    debugShowCheckedModeBanner: false,
    theme: ThemeData(
      brightness: Brightness.dark,
      scaffoldBackgroundColor: navy,
      colorScheme: ColorScheme.fromSeed(
        seedColor: lavender,
        brightness: Brightness.dark,
      ),
      fontFamily: 'sans',
      useMaterial3: true,
      cardTheme: const CardThemeData(
        color: surface,
        margin: EdgeInsets.zero,
        elevation: 0,
      ),
    ),
    home: const HomePage(),
  );
}

class Panel extends StatelessWidget {
  const Panel({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(18),
    this.accent = false,
  });
  final Widget child;
  final EdgeInsets padding;
  final bool accent;
  @override
  Widget build(BuildContext context) => Container(
    padding: padding,
    decoration: BoxDecoration(
      color: accent ? const Color(0xFF27223B) : surface,
      borderRadius: BorderRadius.circular(18),
      border: Border.all(
        color: accent
            ? lavender.withValues(alpha: .28)
            : lavender.withValues(alpha: .12),
      ),
      boxShadow: [
        BoxShadow(
          color: Colors.black.withValues(alpha: .18),
          blurRadius: 24,
          offset: const Offset(0, 12),
        ),
      ],
    ),
    child: child,
  );
}

class Label extends StatelessWidget {
  const Label(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) => Text(
    text,
    style: const TextStyle(
      color: muted,
      fontSize: 12,
      fontWeight: FontWeight.w500,
    ),
  );
}

String money(dynamic value, dynamic currency) =>
    '${currency ?? 'ARS'} ${value ?? '0'}';

class HomePage extends StatefulWidget {
  const HomePage({super.key});
  @override
  State<HomePage> createState() => _HomePageState();
}

class _HomePageState extends State<HomePage> {
  final storage = const FlutterSecureStorage();
  McpClient? client;
  Map<String, dynamic>? overview;
  List<dynamic> recoveries = [];
  List<dynamic> movements = [];
  String? error;
  int tab = 0;

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    final token = await storage.read(key: 'mobileToken');
    if (baseUrl.isEmpty) {
      setState(() => error = 'Esta versión no tiene configurada la URL.');
      return;
    }
    if (token == null) {
      setState(() => error = 'Iniciá sesión para continuar.');
      return;
    }
    client = McpClient(token);
    try {
      final result = await Future.wait([
        client!.call('get_overview'),
        client!.call('list_recoveries'),
        client!.call('list_movements'),
      ]);
      if (mounted) {
        setState(() {
          overview = result[0] as Map<String, dynamic>;
          recoveries = result[1] as List<dynamic>;
          movements = result[2] as List<dynamic>;
          error = null;
        });
      }
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    }
  }

  Future<void> login() async {
    final email = TextEditingController();
    final password = TextEditingController();
    var pending = false;
    await showDialog<void>(
      context: context,
      builder: (_) => StatefulBuilder(
        builder: (dialog, setDialog) => AlertDialog(
          backgroundColor: surface,
          title: const Text('Entrar a Buckets'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: email,
                keyboardType: TextInputType.emailAddress,
                decoration: const InputDecoration(labelText: 'Email'),
              ),
              TextField(
                controller: password,
                obscureText: true,
                decoration: const InputDecoration(labelText: 'Password'),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: pending ? null : () => Navigator.pop(dialog),
              child: const Text('Cancelar'),
            ),
            FilledButton(
              onPressed: pending
                  ? null
                  : () async {
                      setDialog(() => pending = true);
                      try {
                        final response = await http.post(
                          Uri.parse('$baseUrl/api/mobile/auth/login'),
                          headers: {'Content-Type': 'application/json'},
                          body: jsonEncode({
                            'email': email.text.trim(),
                            'password': password.text,
                          }),
                        );
                        if (response.statusCode != 200) {
                          throw Exception('Email o password incorrectos.');
                        }
                        final body =
                            jsonDecode(response.body) as Map<String, dynamic>;
                        await storage.write(
                          key: 'mobileToken',
                          value: body['token'] as String,
                        );
                        if (dialog.mounted) Navigator.pop(dialog);
                        await load();
                      } catch (e) {
                        if (mounted) {
                          ScaffoldMessenger.of(
                            context,
                          ).showSnackBar(SnackBar(content: Text(e.toString())));
                        }
                        setDialog(() => pending = false);
                      }
                    },
              child: Text(pending ? 'Entrando...' : 'Entrar'),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        backgroundColor: navy,
        title: const Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Buckets', style: TextStyle(fontWeight: FontWeight.w700)),
            Label('Tu dinero, claro'),
          ],
        ),
        actions: [
          IconButton(onPressed: load, icon: const Icon(Icons.refresh_rounded)),
          IconButton(
            onPressed: login,
            icon: const Icon(Icons.account_circle_outlined),
          ),
        ],
      ),
      body: error != null
          ? _Error(error!, onLogin: login)
          : overview == null
          ? const Center(child: CircularProgressIndicator(color: lavender))
          : RefreshIndicator(
              color: lavender,
              onRefresh: load,
              child: ListView(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 96),
                children: [
                  _Header(tab: tab),
                  const SizedBox(height: 18),
                  _MainDashboard(
                    overview: overview!,
                    recoveries: recoveries,
                    movements: movements,
                  ),
                  const SizedBox(height: 20),
                  _QuickAction(onTap: () => _quickAdd(context)),
                ],
              ),
            ),
      bottomNavigationBar: NavigationBar(
        backgroundColor: const Color(0xFF171522),
        indicatorColor: lavender.withValues(alpha: .18),
        selectedIndex: tab,
        onDestinationSelected: (value) => setState(() => tab = value),
        destinations: const [
          NavigationDestination(
            icon: Icon(Icons.grid_view_rounded),
            label: 'Resumen',
          ),
          NavigationDestination(
            icon: Icon(Icons.receipt_long_rounded),
            label: 'Movimientos',
          ),
          NavigationDestination(
            icon: Icon(Icons.account_balance_wallet_rounded),
            label: 'Cuentas',
          ),
        ],
      ),
      floatingActionButton: overview == null
          ? null
          : FloatingActionButton.extended(
              backgroundColor: lavender,
              foregroundColor: navy,
              onPressed: () => _quickAdd(context),
              icon: const Icon(Icons.add),
              label: const Text(
                'Quick Add',
                style: TextStyle(fontWeight: FontWeight.w700),
              ),
            ),
    );
  }

  void _quickAdd(BuildContext context) => showModalBottomSheet(
    context: context,
    isScrollControlled: true,
    backgroundColor: surface,
    builder: (_) =>
        QuickAdd(client: client!, overview: overview!, onSaved: load),
  );
}

class _Error extends StatelessWidget {
  const _Error(this.message, {required this.onLogin});
  final String message;
  final VoidCallback onLogin;
  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(28),
      child: Panel(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.lock_outline_rounded, color: lavender, size: 42),
            const SizedBox(height: 16),
            Text(message, textAlign: TextAlign.center),
            const SizedBox(height: 18),
            FilledButton(
              onPressed: onLogin,
              child: const Text('Iniciar sesión'),
            ),
          ],
        ),
      ),
    ),
  );
}

class _Header extends StatelessWidget {
  const _Header({required this.tab});
  final int tab;
  @override
  Widget build(BuildContext context) => Row(
    mainAxisAlignment: MainAxisAlignment.spaceBetween,
    crossAxisAlignment: CrossAxisAlignment.end,
    children: [
      const Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Resumen financiero',
            style: TextStyle(color: lavender, fontWeight: FontWeight.w600),
          ),
          SizedBox(height: 5),
          Text(
            'Hola, Nacho',
            style: TextStyle(fontSize: 25, fontWeight: FontWeight.w700),
          ),
        ],
      ),
      Text(
        tab == 0 ? 'Agosto 2026' : 'Tu actividad',
        style: const TextStyle(color: muted, fontSize: 12),
      ),
    ],
  );
}

class _MainDashboard extends StatelessWidget {
  const _MainDashboard({
    required this.overview,
    required this.recoveries,
    required this.movements,
  });
  final Map<String, dynamic> overview;
  final List<dynamic> recoveries;
  final List<dynamic> movements;
  @override
  Widget build(BuildContext context) {
    final net = overview['netWorth'] as Map<String, dynamic>? ?? {};
    final accounts = (overview['accounts'] as List<dynamic>? ?? []);
    final buckets = (overview['buckets'] as List<dynamic>? ?? [])
        .where((b) => b['isPaymentBucket'] != true)
        .toList();
    final cards = accounts.where((a) => a['type'] == 'credit_card').toList();
    final attention =
        recoveries.isNotEmpty ||
        buckets.any((b) => (double.tryParse('${b['available']}') ?? 0) < 0);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Panel(
          accent: true,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Label('PATRIMONIO NETO'),
              const SizedBox(height: 8),
              Text(
                net['netWorthArs'] == null
                    ? 'Sin tasa USD/ARS'
                    : money(net['netWorthArs'], 'ARS'),
                style: const TextStyle(
                  fontSize: 31,
                  fontWeight: FontWeight.w800,
                ),
              ),
              if (net['netWorthUsd'] != null)
                Text(
                  money(net['netWorthUsd'], 'USD'),
                  style: const TextStyle(
                    color: lavender,
                    fontSize: 19,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              const SizedBox(height: 10),
              const Text(
                'Activos menos deuda de tarjetas',
                style: TextStyle(color: muted, fontSize: 12),
              ),
              if (net['netWorthArs'] != null)
                Text(
                  'Tasa usada: ${overview['fxRateUsdArs'] ?? '—'} ARS por USD',
                  style: const TextStyle(color: muted, fontSize: 11),
                ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        _MoneyGrid(accounts: accounts, overview: overview),
        if (attention) ...[
          const SizedBox(height: 14),
          Panel(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Row(
                  children: [
                    Icon(
                      Icons.warning_amber_rounded,
                      color: Color(0xFFFFC76B),
                      size: 18,
                    ),
                    SizedBox(width: 8),
                    Text(
                      'Requiere atención',
                      style: TextStyle(
                        color: Color(0xFFFFC76B),
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                if (recoveries.isNotEmpty)
                  _AttentionRow(
                    icon: Icons.call_received_rounded,
                    title: 'Dinero a recuperar',
                    value:
                        '${recoveries.length} pendiente${recoveries.length == 1 ? '' : 's'}',
                  ),
                if (buckets.any(
                  (b) => (double.tryParse('${b['available']}') ?? 0) < 0,
                ))
                  _AttentionRow(
                    icon: Icons.trending_down_rounded,
                    title: 'Buckets sobregirados',
                    value: 'Revisar cobertura',
                  ),
              ],
            ),
          ),
          const SizedBox(height: 20),
        ],
        if (buckets.isNotEmpty) ...[
          _SectionTitle(title: 'Salud de tus buckets', action: 'Ver todos'),
          Panel(
            child: Column(
              children: buckets
                  .take(8)
                  .map((b) => _BucketRow(bucket: b))
                  .toList(),
            ),
          ),
        ],
        const SizedBox(height: 20),
        _SectionTitle(title: 'Actividad reciente', action: 'Ver movimientos'),
        Panel(
          child: movements.isEmpty
              ? const Text(
                  'Todavía no hay movimientos',
                  style: TextStyle(color: muted),
                )
              : Column(
                  children: movements
                      .take(6)
                      .map((m) => _MovementRow(movement: m))
                      .toList(),
                ),
        ),
        if (cards.isNotEmpty) ...[
          const SizedBox(height: 20),
          _SectionTitle(title: 'Tarjetas', action: 'Ver cuentas'),
          Panel(
            child: Column(
              children: cards.map((a) => _AccountRow(account: a)).toList(),
            ),
          ),
        ],
        const SizedBox(height: 20),
        _SectionTitle(title: 'Cuentas', action: 'Ver todas'),
        Panel(
          child: Column(
            children: accounts
                .take(6)
                .map((a) => _AccountRow(account: a))
                .toList(),
          ),
        ),
      ],
    );
  }
}

class _MoneyGrid extends StatelessWidget {
  const _MoneyGrid({required this.accounts, required this.overview});
  final List<dynamic> accounts;
  final Map<String, dynamic> overview;
  @override
  Widget build(BuildContext context) {
    final currencies = ['ARS', 'USD'];
    return Row(
      children: currencies.map((currency) {
        final rows = accounts.where(
          (a) => a['currency'] == currency && a['type'] != 'credit_card',
        );
        final total = rows.fold<double>(
          0,
          (sum, a) => sum + (double.tryParse('${a['balance']}') ?? 0),
        );
        return Expanded(
          child: Padding(
            padding: EdgeInsets.only(right: currency == 'ARS' ? 7 : 0),
            child: Panel(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Label('DINERO REAL · $currency'),
                      Icon(
                        currency == 'ARS'
                            ? Icons.account_balance_rounded
                            : Icons.attach_money_rounded,
                        color: lavender,
                        size: 18,
                      ),
                    ],
                  ),
                  const SizedBox(height: 7),
                  Text(
                    money(total.toStringAsFixed(2), currency),
                    style: const TextStyle(
                      fontSize: 19,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    '${rows.length} cuenta${rows.length == 1 ? '' : 's'}',
                    style: const TextStyle(color: muted, fontSize: 11),
                  ),
                ],
              ),
            ),
          ),
        );
      }).toList(),
    );
  }
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle({required this.title, required this.action});
  final String title;
  final String action;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 9),
    child: Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Text(
          title,
          style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700),
        ),
        Text(
          action,
          style: const TextStyle(
            color: lavender,
            fontSize: 12,
            fontWeight: FontWeight.w600,
          ),
        ),
      ],
    ),
  );
}

class _AttentionRow extends StatelessWidget {
  const _AttentionRow({
    required this.icon,
    required this.title,
    required this.value,
  });
  final IconData icon;
  final String title;
  final String value;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 8),
    child: Row(
      children: [
        Icon(icon, color: lavender, size: 17),
        const SizedBox(width: 9),
        Expanded(child: Text(title)),
        Text(
          value,
          style: const TextStyle(color: lavender, fontWeight: FontWeight.w600),
        ),
      ],
    ),
  );
}

class _BucketRow extends StatelessWidget {
  const _BucketRow({required this.bucket});
  final dynamic bucket;
  @override
  Widget build(BuildContext context) {
    final amount = double.tryParse('${bucket['available']}') ?? 0;
    final target = double.tryParse(
      '${bucket['monthlyTarget'] ?? bucket['goalTarget']}',
    );
    final progress = target == null || target <= 0
        ? null
        : (amount / target).clamp(0.0, 1.0);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Column(
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  '${bucket['name']}',
                  style: const TextStyle(fontWeight: FontWeight.w600),
                ),
              ),
              Text(
                money(bucket['available'], bucket['currency']),
                style: TextStyle(
                  color: amount < 0 ? red : Colors.white,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ],
          ),
          if (progress != null) ...[
            const SizedBox(height: 7),
            ClipRRect(
              borderRadius: BorderRadius.circular(4),
              child: LinearProgressIndicator(
                value: progress,
                minHeight: 5,
                backgroundColor: Colors.white10,
                color: amount < 0 ? red : lavender,
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _MovementRow extends StatelessWidget {
  const _MovementRow({required this.movement});
  final dynamic movement;
  @override
  Widget build(BuildContext context) {
    final income = movement['type'] == 'income';
    final amount = movement['amountTo'] ?? movement['amountFrom'] ?? '0';
    final currency =
        movement['currencyTo'] ?? movement['currencyFrom'] ?? 'ARS';
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 7),
      child: Row(
        children: [
          CircleAvatar(
            radius: 17,
            backgroundColor: (income ? green : lavender).withValues(alpha: .13),
            child: Icon(
              income
                  ? Icons.arrow_downward_rounded
                  : Icons.arrow_upward_rounded,
              color: income ? green : lavender,
              size: 17,
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  movement['description'] ?? 'Movimiento',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontWeight: FontWeight.w600),
                ),
                Text(
                  income ? 'Ingreso' : 'Gasto',
                  style: const TextStyle(color: muted, fontSize: 11),
                ),
              ],
            ),
          ),
          Text(
            '${income ? '+' : '-'}${money(amount, currency)}',
            style: TextStyle(
              color: income ? green : Colors.white,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}

class _AccountRow extends StatelessWidget {
  const _AccountRow({required this.account});
  final dynamic account;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 8),
    child: Row(
      children: [
        Icon(
          account['type'] == 'credit_card'
              ? Icons.credit_card_rounded
              : Icons.account_balance_rounded,
          color: lavender,
          size: 20,
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                '${account['name']}',
                style: const TextStyle(fontWeight: FontWeight.w600),
              ),
              Text(
                '${account['type']} · ${account['currency']}',
                style: const TextStyle(color: muted, fontSize: 11),
              ),
            ],
          ),
        ),
        Text(
          money(account['balance'], account['currency']),
          style: const TextStyle(fontWeight: FontWeight.w600),
        ),
      ],
    ),
  );
}

class _QuickAction extends StatelessWidget {
  const _QuickAction({required this.onTap});
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => OutlinedButton.icon(
    onPressed: onTap,
    icon: const Icon(Icons.add_circle_outline_rounded),
    label: const Text('Registrar movimiento'),
    style: OutlinedButton.styleFrom(
      foregroundColor: lavender,
      side: BorderSide(color: lavender.withValues(alpha: .45)),
      minimumSize: const Size.fromHeight(48),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
    ),
  );
}

class QuickAdd extends StatefulWidget {
  const QuickAdd({
    super.key,
    required this.client,
    required this.overview,
    required this.onSaved,
  });
  final McpClient client;
  final Map<String, dynamic> overview;
  final VoidCallback onSaved;
  @override
  State<QuickAdd> createState() => _QuickAddState();
}

class _QuickAddState extends State<QuickAdd> {
  String type = 'expense',
      account = '',
      bucket = '',
      amount = '',
      description = '';
  bool saving = false;
  Future<void> save() async {
    if (amount.isEmpty || account.isEmpty) return;
    setState(() => saving = true);
    try {
      await widget.client.call('create_movement', {
        'type': type,
        if (type == 'expense') ...{
          'amountFrom': amount,
          'accountFromId': account,
          'bucketId': bucket.isEmpty ? null : bucket,
        } else ...{
          'amountTo': amount,
          'accountToId': account,
        },
        'description': description.isEmpty ? null : description,
      });
      if (mounted) {
        widget.onSaved();
        Navigator.pop(context);
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.toString())));
      }
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final accounts = (widget.overview['accounts'] as List<dynamic>? ?? [])
        .where((a) => a['type'] != 'credit_card')
        .toList();
    final buckets = (widget.overview['buckets'] as List<dynamic>? ?? [])
        .where((b) => b['isPaymentBucket'] != true)
        .toList();
    return Padding(
      padding: EdgeInsets.only(
        left: 20,
        right: 20,
        top: 22,
        bottom: MediaQuery.viewInsetsOf(context).bottom + 20,
      ),
      child: ListView(
        shrinkWrap: true,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              const Text(
                'Registrar movimiento',
                style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700),
              ),
              IconButton(
                onPressed: () => Navigator.pop(context),
                icon: const Icon(Icons.close),
              ),
            ],
          ),
          const SizedBox(height: 12),
          SegmentedButton<String>(
            segments: const [
              ButtonSegment(value: 'expense', label: Text('Gasto')),
              ButtonSegment(value: 'income', label: Text('Ingreso')),
            ],
            selected: {type},
            onSelectionChanged: (s) => setState(() => type = s.first),
          ),
          TextField(
            autofocus: true,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            style: const TextStyle(fontSize: 32, fontWeight: FontWeight.w700),
            decoration: const InputDecoration(
              prefixText: '\$ ',
              labelText: 'Monto',
            ),
            onChanged: (v) => amount = v,
          ),
          DropdownButtonFormField<String>(
            initialValue: account.isEmpty ? null : account,
            decoration: const InputDecoration(labelText: 'Cuenta'),
            items: accounts
                .map(
                  (a) => DropdownMenuItem(
                    value: a['id'] as String,
                    child: Text('${a['name']} (${a['currency']})'),
                  ),
                )
                .toList(),
            onChanged: (v) => setState(() => account = v ?? ''),
          ),
          if (type == 'expense')
            DropdownButtonFormField<String>(
              initialValue: bucket,
              decoration: const InputDecoration(labelText: 'Bucket (opcional)'),
              items: [
                const DropdownMenuItem(value: '', child: Text('Sin categoría')),
                ...buckets.map(
                  (b) => DropdownMenuItem(
                    value: b['id'] as String,
                    child: Text('${b['name']} (${b['currency']})'),
                  ),
                ),
              ],
              onChanged: (v) => setState(() => bucket = v ?? ''),
            ),
          TextField(
            decoration: const InputDecoration(
              labelText: 'Descripción (opcional)',
            ),
            onChanged: (v) => description = v,
          ),
          const SizedBox(height: 18),
          FilledButton.icon(
            onPressed: saving ? null : save,
            icon: const Icon(Icons.check),
            label: Text(saving ? 'Guardando...' : 'Guardar'),
          ),
        ],
      ),
    );
  }
}

void main() => runApp(const MyApp());

import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;

const lavender = Color(0xFFB9A7FF);
const bucketsBaseUrl = String.fromEnvironment('BUCKETS_BASE_URL');

class McpClient {
  McpClient(this.baseUrl, this.token);
  final String baseUrl;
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
      colorScheme: ColorScheme.fromSeed(
        seedColor: lavender,
        brightness: Brightness.dark,
      ),
      scaffoldBackgroundColor: const Color(0xFF11101A),
      useMaterial3: true,
    ),
    home: const HomePage(),
  );
}

class QuickAddPage extends StatefulWidget {
  const QuickAddPage({
    super.key,
    required this.client,
    required this.overview,
    required this.onSaved,
  });
  final McpClient client;
  final Map<String, dynamic> overview;
  final VoidCallback onSaved;

  @override
  State<QuickAddPage> createState() => _QuickAddPageState();
}

class _QuickAddPageState extends State<QuickAddPage> {
  String type = 'expense';
  String accountId = '';
  String bucketId = '';
  String amount = '';
  String description = '';
  String sharedWith = '';
  String myShare = '';
  bool shared = false;
  bool saving = false;

  List<dynamic> get accounts =>
      (widget.overview['accounts'] as List<dynamic>? ?? [])
          .where((a) => a['type'] != 'credit_card')
          .toList();
  List<dynamic> get buckets =>
      (widget.overview['buckets'] as List<dynamic>? ?? [])
          .where((b) => b['isPaymentBucket'] != true)
          .toList();

  Future<void> save() async {
    if (amount.isEmpty || accountId.isEmpty) return;
    if (type == 'expense' &&
        shared &&
        (bucketId.isEmpty || myShare.isEmpty || sharedWith.isEmpty)) {
      return;
    }
    setState(() => saving = true);
    try {
      final args = <String, dynamic>{
        'type': type,
        'description': description.isEmpty ? null : description,
      };
      if (type == 'expense') {
        args.addAll({
          'amountFrom': amount,
          'accountFromId': accountId,
          'bucketId': bucketId.isEmpty ? null : bucketId,
          if (shared) 'bucketAmount': myShare,
          if (shared) 'sharedWith': sharedWith,
        });
      } else {
        args.addAll({'amountTo': amount, 'accountToId': accountId});
      }
      await widget.client.call('create_movement', args);
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('Movimiento guardado')));
      widget.onSaved();
      Navigator.pop(context);
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Quick Add')),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          SegmentedButton<String>(
            segments: const [
              ButtonSegment(
                value: 'expense',
                label: Text('Gasto'),
                icon: Icon(Icons.arrow_upward),
              ),
              ButtonSegment(
                value: 'income',
                label: Text('Ingreso'),
                icon: Icon(Icons.arrow_downward),
              ),
            ],
            selected: {type},
            onSelectionChanged: (selection) =>
                setState(() => type = selection.first),
          ),
          const SizedBox(height: 20),
          TextField(
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            autofocus: true,
            style: const TextStyle(fontSize: 34, fontWeight: FontWeight.bold),
            decoration: const InputDecoration(
              prefixText: '\$ ',
              labelText: 'Monto',
            ),
            onChanged: (value) => amount = value,
          ),
          const SizedBox(height: 16),
          DropdownButtonFormField<String>(
            initialValue: accountId.isEmpty ? null : accountId,
            decoration: const InputDecoration(labelText: 'Cuenta'),
            items: accounts
                .map(
                  (account) => DropdownMenuItem(
                    value: account['id'] as String,
                    child: Text('${account['name']} (${account['currency']})'),
                  ),
                )
                .toList(),
            onChanged: (value) => setState(() => accountId = value ?? ''),
          ),
          if (type == 'expense') ...[
            const SizedBox(height: 16),
            DropdownButtonFormField<String>(
              initialValue: bucketId,
              decoration: const InputDecoration(labelText: 'Bucket (opcional)'),
              items: [
                const DropdownMenuItem(value: '', child: Text('Sin categoría')),
                ...buckets.map(
                  (bucket) => DropdownMenuItem(
                    value: bucket['id'] as String,
                    child: Text('${bucket['name']} (${bucket['currency']})'),
                  ),
                ),
              ],
              onChanged: (value) => setState(() => bucketId = value ?? ''),
            ),
            const SizedBox(height: 12),
            SwitchListTile(
              title: const Text('Es un gasto compartido'),
              value: shared,
              onChanged: (value) => setState(() => shared = value),
              contentPadding: EdgeInsets.zero,
            ),
            if (shared) ...[
              TextField(
                decoration: const InputDecoration(labelText: 'A recuperar de'),
                onChanged: (value) => sharedWith = value,
              ),
              TextField(
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                decoration: const InputDecoration(labelText: 'Mi parte'),
                onChanged: (value) => myShare = value,
              ),
            ],
          ],
          const SizedBox(height: 16),
          TextField(
            decoration: const InputDecoration(
              labelText: 'Descripción (opcional)',
            ),
            onChanged: (value) => description = value,
          ),
          const SizedBox(height: 24),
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
  String? error;

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    final token = await storage.read(key: 'mobileToken');
    if (bucketsBaseUrl.isEmpty) {
      setState(
        () => error = 'Esta versión no tiene configurada la URL de staging.',
      );
      return;
    }
    if (token == null) {
      setState(() => error = 'Iniciá sesión para continuar.');
      return;
    }
    client = McpClient(bucketsBaseUrl, token);
    try {
      final data = await client!.call('get_overview') as Map<String, dynamic>;
      final pending = await client!.call('list_recoveries') as List<dynamic>;
      setState(() {
        overview = data;
        recoveries = pending;
        error = null;
      });
    } catch (exception) {
      setState(() => error = exception.toString());
    }
  }

  Future<void> login() async {
    final email = TextEditingController();
    final password = TextEditingController();
    var pending = false;
    await showDialog<void>(
      context: context,
      builder: (_) => StatefulBuilder(
        builder: (dialogContext, setDialogState) => AlertDialog(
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
              onPressed: pending ? null : () => Navigator.pop(dialogContext),
              child: const Text('Cancelar'),
            ),
            FilledButton(
              onPressed: pending
                  ? null
                  : () async {
                      setDialogState(() => pending = true);
                      try {
                        final response = await http.post(
                          Uri.parse('$bucketsBaseUrl/api/mobile/auth/login'),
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
                        if (dialogContext.mounted) Navigator.pop(dialogContext);
                        await load();
                      } catch (exception) {
                        if (mounted) {
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(content: Text(exception.toString())),
                          );
                        }
                        setDialogState(() => pending = false);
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
    final net = overview?['netWorth'] as Map<String, dynamic>?;
    final ars = net?['netWorthArs'];
    final usd = net?['netWorthUsd'];
    return Scaffold(
      appBar: AppBar(
        title: const Text('Buckets'),
        actions: [IconButton(onPressed: login, icon: const Icon(Icons.login))],
      ),
      floatingActionButton: overview == null
          ? null
          : FloatingActionButton.extended(
              onPressed: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => QuickAddPage(
                    client: client!,
                    overview: overview!,
                    onSaved: load,
                  ),
                ),
              ),
              icon: const Icon(Icons.add),
              label: const Text('Quick Add'),
            ),
      body: error != null
          ? Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(error!, textAlign: TextAlign.center),
                    const SizedBox(height: 16),
                    FilledButton(
                      onPressed: login,
                      child: const Text('Iniciar sesión'),
                    ),
                  ],
                ),
              ),
            )
          : overview == null
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: load,
              child: ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  const Text(
                    'Resumen financiero',
                    style: TextStyle(color: lavender),
                  ),
                  const SizedBox(height: 8),
                  const Text(
                    'Tu dinero, claro',
                    style: TextStyle(fontSize: 28, fontWeight: FontWeight.bold),
                  ),
                  const SizedBox(height: 20),
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(18),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text(
                            'Patrimonio neto',
                            style: TextStyle(color: lavender),
                          ),
                          const SizedBox(height: 12),
                          Text(
                            ars == null ? 'Sin tasa USD/ARS' : 'ARS $ars',
                            style: const TextStyle(
                              fontSize: 28,
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                          if (usd != null)
                            Text(
                              'USD $usd',
                              style: const TextStyle(fontSize: 20),
                            ),
                          const SizedBox(height: 10),
                          Text(
                            'Cuentas, menos deuda de tarjetas',
                            style: TextStyle(color: Colors.grey.shade400),
                          ),
                        ],
                      ),
                    ),
                  ),
                  if (recoveries.isNotEmpty) ...[
                    const SizedBox(height: 12),
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(18),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Text(
                              'A recuperar',
                              style: TextStyle(
                                fontSize: 18,
                                fontWeight: FontWeight.bold,
                              ),
                            ),
                            const SizedBox(height: 8),
                            ...recoveries.map(
                              (recovery) => ListTile(
                                contentPadding: EdgeInsets.zero,
                                title: Text(
                                  recovery['sharedWith'] ?? 'Gasto compartido',
                                ),
                                trailing: Text(
                                  '${recovery['currency']} ${recovery['amount']}',
                                ),
                                subtitle: const Text('Pendiente'),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                  const SizedBox(height: 12),
                  ...((overview!['accounts'] as List<dynamic>? ?? []).map(
                    (account) => ListTile(
                      leading: const Icon(Icons.account_balance),
                      title: Text(account['name']),
                      subtitle: Text(
                        '${account['type']} · ${account['currency']}',
                      ),
                      trailing: Text(
                        '${account['currency']} ${account['balance']}',
                      ),
                    ),
                  )),
                ],
              ),
            ),
    );
  }
}

void main() => runApp(const MyApp());

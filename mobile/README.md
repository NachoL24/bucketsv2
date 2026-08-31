# Buckets Mobile

Cliente Android inicial de Buckets construido con Flutter.

## Requisitos locales

- Flutter 3.47+
- Dart 3.13+
- Android SDK 36+
- Java 17+

## Ejecutar

```bash
flutter pub get
flutter run
```

En la primera pantalla se configura:

- URL base de Buckets, sin `/` final;
- API key de Buckets.

La app consume el MCP HTTP existente (`/api/mcp`) y usa estas herramientas:

- `get_overview`
- `list_recoveries`
- `create_movement`
- `settle_recovery`

Las credenciales se guardan con `flutter_secure_storage` y no se incluyen en el repositorio.

## Build

```bash
flutter test
flutter analyze
flutter build apk --debug
```

El APK debug queda en `build/app/outputs/flutter-apk/app-debug.apk`.

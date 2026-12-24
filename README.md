# LIFEMANAGER

Aplicación web personal para organizar tareas y controlar ingresos y gastos. Usa HTML, CSS, JavaScript y Supabase Auth/Data API. No requiere framework ni proceso de compilación.

## Configuración de Supabase

1. `supabase-config.js` contiene la URL del proyecto y la clave pública publishable/anon. Nunca pongas una clave `service_role` o `secret` en la aplicación.
2. En Authentication → URL Configuration, registra la URL del sitio y la URL que uses durante desarrollo como redirecciones permitidas para confirmación de correo y recuperación de contraseña.
3. En la configuración de Auth, permite nuevos registros por correo y contraseña.
4. Comprueba que estén disponibles las tablas `public.tasks`, `public.transactions` y `public.user_settings` con RLS y políticas por `auth.uid()`.

La biblioteca `@supabase/supabase-js` v2 se carga desde jsDelivr en `index.html`. La aplicación necesita conexión a internet para cargarla y comunicarse con Supabase. Si el CDN o el proyecto no están disponibles, se muestran mensajes de conexión y los datos pendientes permanecen en la copia local por usuario.

## Registro abierto

El formulario permite crear una cuenta con correo electrónico y contraseña y llama a Supabase Auth sin códigos ni metadata de invitación. Supabase todavía tiene configurado el trigger `require_signup_invitation`, que exige un código para crear usuarios. Mientras ese trigger siga activo, el servidor puede rechazar los nuevos registros. Para que el registro abierto funcione realmente, el administrador del proyecto debe desactivar o sustituir esa restricción desde Supabase. Esta aplicación no modifica el trigger ni la base de datos.

## Ejecutar localmente

Para usar Auth y los enlaces de confirmación, inicia un servidor local desde esta carpeta:

```bash
npx serve .
```

Usa la dirección que imprima el comando y agrégala a las redirecciones permitidas de Supabase. Abrir el HTML directamente con `file://` puede impedir el flujo de Auth.

## Funciones

- Registro con correo y contraseña, inicio y cierre de sesión, recuperación de contraseña.
- Tareas con prioridad, fecha límite, estado, filtros y orden.
- Ingresos y gastos con categorías, filtros por período e historial.
- Resumen, balance y gráfico mensual.
- Tema claro y oscuro guardado por cuenta.
- Diseño adaptable a computadora, tablet y celular.

## Datos y migración

Los registros remotos se consultan con la sesión actual y las políticas RLS. La copia local nueva y la cola de cambios pendientes usan claves distintas por ID de usuario. Al cambiar de cuenta, el panel anterior se oculta antes de consultar los datos nuevos.

En el primer acceso se puede importar el antiguo contenido de `lifemanager-data-v1` y `lifemanager-theme` a la cuenta actual. La aplicación no borra ni sobrescribe esas claves originales. La importación usa `upsert` con `(user_id, id)`, por lo que puede reintentarse si se corta la conexión. Los cambios hechos sin conexión se conservan en una cola local por cuenta y se reintentan al volver la conexión.

## Archivos

- `index.html`: vistas de acceso y aplicación; carga el cliente Supabase desde CDN.
- `styles.css`: diseño actual, estilos de autenticación y estados de sincronización.
- `app.js`: autenticación, funciones existentes, separación por cuenta y cola de sincronización.
- `supabase-config.js`: URL y marcador para la clave pública del proyecto.
- `supabase/schema.sql`: esquema ya preparado. La integración no lo modifica ni lo ejecuta.

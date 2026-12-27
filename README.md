# LIFEMANAGER

LifeManager reúne en un solo espacio la organización de tareas y el seguimiento de finanzas personales. El panel presenta actividad, progreso, ingresos, gastos y balance, con una interfaz adaptable a computadora, tablet y celular.

## Funcionalidades

- Crear, editar, completar y eliminar tareas; asignar prioridad, fecha límite y aplicar filtros.
- Registrar ingresos y gastos con categoría y fecha; editar, eliminar y filtrar movimientos por período.
- Consultar balance, actividad reciente y gráficos mensuales.
- Iniciar sesión, crear cuentas con correo y contraseña, cerrar sesión y recuperar la contraseña mediante Supabase Auth.
- Sincronizar datos y preferencia de tema por usuario usando Supabase y políticas RLS.
- Mantener una copia local por cuenta y una cola de cambios pendientes para reintentar operaciones cuando vuelve la conexión.
- Importar de forma confirmada datos guardados por una versión anterior. Las claves originales de `localStorage` se conservan.

## Tecnologías

- HTML5, CSS3 y JavaScript sin framework ni proceso de compilación.
- Supabase Auth y Supabase Data API para autenticación y almacenamiento por cuenta.
- `localStorage` para la sesión de Supabase, preferencias y respaldo local de la aplicación.
- Canvas 2D para el gráfico de ingresos y gastos.
- `@supabase/supabase-js` v2 desde jsDelivr; las fuentes tipográficas se cargan desde Google Fonts.

La clave de Supabase incluida en `supabase-config.js` es la clave pública publishable. Se entrega al navegador y no es una clave secreta. La seguridad de los datos depende de las políticas RLS. No se debe poner una clave `service_role` o secret en el cliente.

## Requisitos previos

- Un proyecto Supabase con las tablas `public.tasks`, `public.transactions` y `public.user_settings` y sus políticas RLS por `auth.uid()`.
- Auth por correo y contraseña habilitado.
- Las URL de desarrollo y producción añadidas a la lista de redirecciones permitidas de Supabase Auth para confirmación y recuperación de contraseña.
- Node.js solo si se usa el servidor local `npx serve`.

### Estado del registro abierto

El formulario envía correo y contraseña sin código de invitación. Sin embargo, el proyecto Supabase todavía tiene el trigger `require_signup_invitation`, que exige una invitación al crear usuarios. Mientras esa restricción siga activa, Supabase puede rechazar los registros nuevos. El trigger debe retirarse o cambiarse desde el proyecto Supabase antes de que el registro abierto funcione; este repositorio no hace cambios en la base de datos.

## Ejecución local

Desde la raíz del proyecto, inicia un servidor estático:

```bash
npx serve .
```

Abre la dirección local que indique el comando y añádela a las redirecciones permitidas en Supabase Auth. Para los flujos de correo y Auth, usa un servidor HTTP en vez de abrir el archivo directamente con `file://`.

## Despliegue estático en Vercel

El punto de entrada es el `index.html` de la raíz y no se necesita compilación. En Vercel, usa el preset **Other**, deja vacío el comando de build y publica la raíz del proyecto. Después añade el dominio de producción de Vercel a las redirecciones permitidas de Supabase Auth.

## Estructura del proyecto

- `index.html`: vistas de autenticación y aplicación; carga los scripts del cliente.
- `styles.css`: diseño, temas y adaptación a pantallas pequeñas.
- `app.js`: autenticación, operaciones de tareas y finanzas, filtros, almacenamiento local y sincronización.
- `supabase-config.js`: URL del proyecto y clave pública publishable.
- `supabase/schema.sql`: definición SQL de tablas, permisos y políticas RLS; la aplicación no lo ejecuta.
- `.gitignore`: excluye archivos `.env`, dependencias, configuración local de Vercel y temporales comunes.

## Créditos

- **Desarrollador:** Roberto Torres.
- **Herramientas de asistencia:** OpenAI Codex y Claude (Anthropic).

## Licencia

No se especifica una licencia en este repositorio. Añade una antes de indicar permisos de reutilización o redistribución.

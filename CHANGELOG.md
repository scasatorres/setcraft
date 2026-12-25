# Cambios

## Sin publicar

- Curva de la sesión: barras de energía con el color de cada fase y línea de BPM, cortada donde hay un hueco o falta el dato, con marcas de aviso y de hueco y una descripción en texto. Sustituye a la tira de fases en la pantalla de la sesión.
- Las sesiones se pueden cambiar de nombre (1 a 60 caracteres) y borrar, con confirmación. Al borrar una, sus canciones pueden salir en las siguientes; no devuelve el cupo de 20 sesiones en 24 horas.
- Artistas de referencia propios: en «Crear sesión» puedes buscar artistas en Spotify, añadirlos, quitarlos y restaurar los iniciales (entre 3 y 20). Las canciones salen de esa lista, y la siguiente sesión del mismo perfil empieza con ella, sin cambiar la del otro perfil ni la de nadie más. Un artista sin canciones en ReccoBeats se rechaza con explicación. El acceso a Spotify se renueva solo; si el permiso ha terminado, se pide entrar de nuevo sin perder las sesiones.
- Un artista ya no se da por cargado si ReccoBeats no devuelve ningún dato de un lote completo de sus canciones o ninguna tiene BPM: se vuelve a pedir en la siguiente sesión.
- La API publicada entra en la base de datos con un rol propio, `setcraft_app`, que lee y escribe pero no puede crear, cambiar ni borrar tablas. Antes usaba el dueño. Si no se puede crear o no entra por el pooler, no se publica.
- La API admite 100 peticiones por minuto desde cada IP: lo aplica el firewall de Vercel, definido en Terraform, que lleva la cuenta por región. Si salta al crear una sesión, la pantalla muestra un fallo y deja reintentar, en vez de avisar del límite diario.
- Crear sesión: eliges perfil (house y tech house, o techno), duración (20 a 240 minutos) y BPM, y recibes una propuesta repartida en fases, con BPM, tonalidad Camelot, avisos en las transiciones de más del 3 % o con choque de tonalidad, huecos que dicen por qué y un enlace «Abrir en Spotify» por canción. Se guarda y sale en «Mis sesiones»; las canciones de tus otras sesiones no se repiten. Hasta 20 sesiones en 24 horas. Las canciones, los títulos y el BPM vienen de ReccoBeats.
- Invitaciones: si Spotify no admite la cuenta de quien abre un enlace, el propietario lo ve en la invitación, con la fecha, y un número junto a «Invitaciones» en la navegación. Se quita con «Ya la he añadido», o al entrar la persona, caducar o anularse la invitación. No se guarda ningún dato de la cuenta rechazada.
- Invitaciones: el propietario crea enlaces de un solo uso que caducan a los 7 días, los copia, los anula y ve quién ha entrado. Quien abre uno entra con su cuenta de Spotify. Hay 5 plazas entre personas e invitaciones pendientes. El propietario puede retirar el acceso a quien ya entró: se borran sus datos al momento y la plaza queda libre; su cuenta se quita aparte en el panel de Spotify.
- El asistente avisa de que el token de Vercel debe abarcar el equipo y todos sus proyectos: limitado a uno falla con `team_unauthorized`.
- El asistente ya conecta con la base del estado en Neon: fallaba con «Endpoint ID is not specified».
- Al fusionar en `main`, GitHub Actions prueba, aplica la infraestructura, migra, publica y comprueba, sin aprobaciones a mitad. Si el plan borra o recrea el proyecto de Vercel o el de Neon, falla sin aplicar nada, salvo que lances `Deploy` a mano marcando `allow_destroy`. Vercel ya no publica por su cuenta.
- El estado de Terraform pasa a un proyecto de Neon aparte. El asistente lo traslada, prepara GitHub y lanza el despliegue; ya no aplica, migra ni publica desde tu equipo.
- El asistente de despliegue guarda las claves de Neon y Vercel en el llavero de macOS y no vuelve a pedirlas; `--olvidar-claves` las borra.
- Base del proyecto: página de estado de la API y de la base de datos, en español e inglés.
- Entrada del propietario con Spotify, pantallas «Mis sesiones» y «Cuenta», salida del dispositivo y borrado de los datos. El estado del sistema pasa a `/estado`.

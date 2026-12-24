# Cambios

## Sin publicar

- El asistente ya conecta con la base del estado en Neon: fallaba con «Endpoint ID is not specified».
- Al fusionar en `main`, GitHub Actions prueba, aplica la infraestructura (con tu aprobación si hay cambios), migra, publica y comprueba. Vercel ya no publica por su cuenta.
- El estado de Terraform pasa a un proyecto de Neon aparte. El asistente lo traslada, prepara GitHub y lanza el despliegue; ya no aplica, migra ni publica desde tu equipo.
- El asistente de despliegue guarda las claves de Neon y Vercel en el llavero de macOS y no vuelve a pedirlas; `--olvidar-claves` las borra.
- Base del proyecto: página de estado de la API y de la base de datos, en español e inglés.
- Entrada del propietario con Spotify, pantallas «Mis sesiones» y «Cuenta», salida del dispositivo y borrado de los datos. El estado del sistema pasa a `/estado`.

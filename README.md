# Sintonizados · Modo equipos

Versión de Sintonizados para **muchos equipos a la vez** (de 3 a 10, pensada para unas 50 personas). Copia aparte del juego original (`Sobremesa\Juegos interactivos\Sintonizados`), que no se tocó.

## Cómo arrancar

- `node servidor-local.mjs` → http://localhost:**8772** (puerto distinto al Sintonizados original, 8771). Los celulares en la misma Wi-Fi entran con el QR, que usa la IP de la red.
- En la pantalla: **Crear sala** → aparece el QR y el código. Cada persona escanea, escribe su nombre y elige su equipo (su mesa).
- **Sala de espera**: número de equipos (3–10), vueltas (1–3), mazo y nombres de los equipos (se editan tocándolos). Tocar a una persona la saca. `🤖 Partida de prueba` llena cada equipo con bots para probar sin celulares.

## Reglas

1. **Equipo psíquico**: en cada ronda le toca a un equipo (van en orden: 1, 2, 3… y se repite según las vueltas). **Todos sus integrantes** ven la tarjeta y el objetivo en su celular, se ponen de acuerdo y **cualquiera** de ellos manda la pista.
2. **Los demás equipos adivinan al mismo tiempo**. Cada equipo tiene un **representante** que rota cada ronda (en orden de llegada, prefiriendo a alguien con señal). Solo él mueve la flecha; su equipo la ve en vivo en sus celulares para aconsejarle, pero **los demás equipos no la ven**.
3. **Fijar**: cuando el representante toca `📌 Fijar aquí`, su flecha aparece en la pantalla y **aparta ese lugar**: nadie más puede fijar a menos de **7°** (una cuña). La zona apartada se ve rayada en los celulares y el botón se apaga ahí. Si dos fijan casi al mismo tiempo en el mismo lugar, gana el primero y al otro le sale "¡Te ganaron ese lugar!".
4. **Tiempo**: 60 s. Los que no fijaron se quedan en el lugar libre más cercano a donde tenían su flecha. Si todos fijan antes, se destapa enseguida.
5. **Puntos**:
   - Equipos que adivinan: **4 / 3 / 2** según la cuña (fuera = 0).
   - Equipo psíquico: **+1 por cada equipo que sume**. Con la separación de 7° en la zona que da puntos (35°) caben **máximo 5 flechas**, así que el psíquico gana **máximo +5** (un equipo que adivina gana máximo 4).
6. Gana el equipo con más puntos al terminar las vueltas.
7. **Jugar por tiempo** (en la sala de espera, "Jugar por: ⏱ Tiempo" y se escribe el tiempo: `30`, `1:30`, `2:00`, `1h`, `2 hrs`…; máximo 5 h): los equipos psíquicos rotan sin límite hasta que se acaba el reloj. Cuando llega a 0, la ronda en curso se termina normal y después salen los resultados.

Tiempos aproximados: unos 2 min por ronda. 7 equipos × 2 vueltas = 14 rondas ≈ 30–35 min.

## Botones de la pantalla (abajo a la derecha)

- `⏹ Cerrar ronda`: cierra la ronda ya (los que no fijaron se quedan donde tengan su flecha).
- `↻ Repetir ronda`: mismo equipo psíquico, tarjeta nueva (si ya había puntos, se quitan).
- `⏭ Saltar equipo`: pasa al siguiente equipo psíquico.
- `■ Terminar`: muestra los resultados con el marcador actual. `Reiniciar`: vuelve a la sala de espera conservando a las personas.
- `QR`: QR y código a media partida, con la lista de quién está sin señal (✕ para sacar).
- Botón secreto: en el celular de alguien del equipo psíquico, tocar 3 veces el logo muestra `Cambiar tarjeta`.

## Si alguien se queda sin señal

- El mismo celular vuelve solo. Desde otro celular, escribir **el mismo nombre** recupera su equipo.
- Si el representante se queda sin señal, pasa a otra persona de su equipo con señal.
- Si nadie del equipo psíquico tiene señal, a los 30 s pasa el siguiente equipo.

## Ajustes (`public/motor.js`)

`SEPARACION = 7` (distancia mínima entre flechas), `PSI_POR_EQUIPO = 1`, `GUESS_SECONDS = 60`, `WEDGE = 7` (ancho de cada cuña).

## Archivos

- `public/motor.js` — reglas (corren en la tele). `public/index.html` — pantalla. `public/jugar.html` — celulares. `public/dial.js` — el dial (flechas de colores y zonas apartadas). `public/style.css` — estilos y colores de los 10 equipos.
- Mazos: `mazos/*.json` → `node armar-mazos.mjs` regenera `public/mazos.js`.

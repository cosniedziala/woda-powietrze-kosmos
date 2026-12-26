# Woda, powietrze, kosmos

Mapa i radar na żywo: samoloty, statki, tramwaje i autobusy w 7 polskich miastach, pociągi i autokary, pogoda, okolica i niebo. Każdą warstwę można włączyć osobno, filtrować i ukrywać pojedyncze obiekty albo całe grupy.

Zwykły JavaScript bez budowania i serwer w Pythonie bez dodatkowych bibliotek (Python 3.11 lub nowszy).

## Uruchomienie

```
python3 server.py
```

Strona otworzy się pod adresem http://localhost:8080. Własne miejsce startowe: skopiuj `static/ustawienia.przyklad.js` jako `static/ustawienia.js`.

Ustawienia przez zmienne środowiskowe, wszystkie opcjonalne:

| Zmienna | Do czego |
|---|---|
| `PORT`, `HOST` | adres serwera |
| `KONTAKT` | adres strony lub repozytorium w nagłówku User-Agent, proszą o niego niektóre źródła |
| `STATE_DIRECTORY` | folder na rozkłady i zapamiętane dane |
| `FLIGHTBYTE_KEY` | klucz FlightByte, dodaje godziny z rozkładu lotów |

## Pliki

- `server.py`: strona, samoloty, statki, satelity
- `vessel.py`, `porty.tsv`: skąd i dokąd płynie statek (z historii pozycji i wpisu załogi) oraz jego zdjęcie z Wikimedia Commons
- `city.py`: komunikacja miejska (GTFS i GTFS-Realtime)
- `rail.py`: pociągi i autokary z [Transitous](https://transitous.org/sources/); pozycja jest liczona z trasy i opóźnienia, nie z GPS
- `extra.py`, `extra2.py`: pozostałe warstwy
- `static/ikony.js`: kształty ikon i dobór ikony do rodzaju samolotu, statku, pojazdu i punktu
- `static/filters.js`: filtry i ukrywanie, `static/warstwy2.js`: opis i wygląd dodatkowych warstw

## Testy

```
node --test tests/filters.test.js tests/ikony.test.js
python3 tests/test_city.py
python3 tests/test_rail.py
python3 tests/test_vessel.py
```

## Dane i licencje

Kod jest na licencji MIT. Dane należą do ich źródeł i mają własne warunki, część z nich pozwala tylko na użytek niekomercyjny. Źródła włączonych warstw są zawsze podpisane na dole mapy.

Dołączone biblioteki i dane: MapLibre GL JS (BSD-3), Astronomy Engine (MIT), satellite.js (MIT), QR Code Generator (MIT, Kazuhiko Arase), krój Barlow (OFL 1.1), porty z UN/LOCODE (PDDL), gwiazdy z d3-celestial (BSD-3), kontury z Natural Earth (domena publiczna). Teksty licencji są w folderze `licencje` albo na początku plików.

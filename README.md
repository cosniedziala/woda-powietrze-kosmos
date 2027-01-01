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
| `WLASCICIEL` | adresy osób, które mogą zapisywać klucze w Ustawieniach, po przecinku; serwer rozpoznaje je po nagłówku `X-User` z bramki logowania. `*` pozwala każdemu, więc używaj go tylko w domu. Bez tej zmiennej zapis jest wyłączony |
| `FLIGHTBYTE_KEY`, `WINDY_KEY` | klucze FlightByte i Windy Webcams, jeśli nie chcesz ich wpisywać w Ustawieniach |

## Pliki

- `server.py`: strona, samoloty, statki, satelity
- `vessel.py`, `porty.tsv`: skąd i dokąd płynie statek (z historii pozycji i wpisu załogi) oraz jego zdjęcie z Wikimedia Commons
- `klucze.py`, `static/ustawienia-panel.js`: Ustawienia, czyli lista źródeł i klucze do nich; klucze są w `STATE_DIRECTORY/klucze.json`, poza repozytorium
- `city.py`: komunikacja miejska (GTFS i GTFS-Realtime)
- `rail.py`: pociągi i autokary z [Transitous](https://transitous.org/sources/); pozycja jest liczona z trasy i opóźnienia, nie z GPS
- `extra.py`, `extra2.py`: pozostałe warstwy
- `live.py`: kamery na żywo z OpenStreetMap i Windy (potrzebny darmowy klucz) oraz publiczne odbiorniki radiowe z Receiverbook; program tylko prowadzi na strony właścicieli
- `places.py`: wyszukiwarka miejscowości ([GeoNames](https://www.geonames.org), CC BY 4.0) i lotnisk ([OurAirports](https://ourairports.com))
- `board.py`: karta miasta i lotniska: ludność ([Wikidata](https://www.wikidata.org)), przyjazdy i odjazdy na dobę (Transitous), przyloty i odloty ([AeroDataBox](https://aerodatabox.com), z kluczem)
- `static/ikony.js`: kształty ikon i dobór ikony do rodzaju samolotu, statku, pojazdu i punktu
- `static/filters.js`: filtry i ukrywanie, `static/warstwy2.js`: opis i wygląd dodatkowych warstw

## Testy

```
node --test tests/filters.test.js tests/ikony.test.js
python3 tests/test_city.py
python3 tests/test_rail.py
python3 tests/test_vessel.py
python3 tests/test_schedule.py
python3 tests/test_klucze.py
python3 tests/test_live.py
python3 tests/test_places.py
python3 tests/test_board.py
```

## Dane i licencje

Kod jest na licencji MIT. Dane należą do ich źródeł i mają własne warunki, część z nich pozwala tylko na użytek niekomercyjny. Źródła włączonych warstw są zawsze podpisane na dole mapy.

Dołączone biblioteki i dane: MapLibre GL JS (BSD-3), Astronomy Engine (MIT), satellite.js (MIT), krój Barlow (OFL 1.1), porty z UN/LOCODE (PDDL), gwiazdy z d3-celestial (BSD-3), kontury z Natural Earth (domena publiczna). Teksty licencji są w folderze `licencje` albo na początku plików.

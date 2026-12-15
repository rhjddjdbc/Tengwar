"use strict";

/* ═══════════════════════════════════════════════════════════════
   SYMBOL LIBRARY for drawings — plain data read by BOTH renderers:
   the editor (40-drawing.js) and src/diagram/drawing.rs, which embeds
   this file at compile time (include_str!). One definition per symbol,
   so the editor, the preview and the exports always draw it the same.
   Keep the block between the markers free of backticks and dollars.

   @name "Label" category WxH [size=WxH] [text=below|inside|x,y,w,h]
        [outline=ellipse] [style=line] [aspect=fixed] [tags="…"]
   then one part per line, coordinates in the W×H box, stretched to
   the element (strokes keep their width):
     F …  filled with the element's fill, outlined in its line colour
     S …  line only                D …  filled with the line colour
     rect x y w h [radius] · ellipse cx cy rx ry · circle cx cy r
     line x1 y1 x2 y2 · poly x,y x,y … · pline x,y x,y …
     path <SVG path data starting with M; arcs without rotation>
     T x y size "text"   text in the line colour, centred on x,y
   style=line: schematic look (no fill, lines in the text colour).
   ═══════════════════════════════════════════════════════════════ */
(typeof window !== 'undefined' ? window : globalThis).TengwarSymbolSource = String.raw`
@@BEGIN SYMBOLS@@
#category network "Network & IT"
#category software "Software & cloud"
#category flow "Flowchart"
#category uml "UML"
#category electric "Electrical & logic"
#category signs "Arrows & signs"
@server "Server" network 48x60 text=below aspect=fixed tags="rechner host computer rack"
  F rect 6 2 36 56 3
  S line 6 20 42 20
  S line 6 38 42 38
  D circle 12.5 11 1.8
  D circle 12.5 29 1.8
  D circle 12.5 47 1.8
  S line 19 11 35 11
  S line 19 29 35 29
  S line 19 47 35 47
@desktop "Computer" network 56x48 text=below aspect=fixed tags="pc rechner bildschirm monitor arbeitsplatz client"
  F rect 2 2 52 34 3
  S rect 6 6 44 26 1
  F poly 22,36 34,36 36,44 20,44
  S line 14 45 42 45
@laptop "Laptop" network 60x40 text=below aspect=fixed tags="notebook rechner client"
  F rect 8 2 44 28 2
  S rect 12 6 36 20 1
  F poly 2,30 58,30 54,37 6,37
  S line 26 33.5 34 33.5
@phone "Phone" network 32x56 text=below aspect=fixed tags="handy smartphone telefon mobil"
  F rect 3 2 26 52 5
  S rect 6 9 20 34 1
  S line 13 5.5 19 5.5
  D circle 16 48.5 2
@tablet "Tablet" network 44x56 text=below aspect=fixed tags="ipad mobil"
  F rect 2 2 40 52 4
  S rect 6 7 32 40 1
  D circle 22 51 1.6
@router "Router" network 56x40 text=below aspect=fixed tags="netzwerk gateway"
  F path M2 13 L2 27 A26 10 0 0 0 54 27 L54 13 Z
  F ellipse 28 13 26 10
  S line 17 10 33 10
  S pline 29,7 33,10 29,13
  S line 39 16 23 16
  S pline 27,13 23,16 27,19
@switch "Switch" network 64x32 text=below aspect=fixed tags="netzwerk hub lan"
  F rect 2 6 60 20 3
  S line 8 11 30 11
  S rect 8 16 6 6 0.5
  S rect 17 16 6 6 0.5
  S rect 26 16 6 6 0.5
  S rect 35 16 6 6 0.5
  S rect 44 16 6 6 0.5
  D circle 54 12 1.5
  D circle 58 12 1.5
@firewall "Firewall" network 56x44 text=below aspect=fixed tags="sicherheit mauer schutz"
  F rect 2 2 52 40 2
  S line 2 12 54 12
  S line 2 22 54 22
  S line 2 32 54 32
  S line 20 2 20 12
  S line 38 2 38 12
  S line 11 12 11 22
  S line 29 12 29 22
  S line 47 12 47 22
  S line 20 22 20 32
  S line 38 22 38 32
  S line 11 32 11 42
  S line 29 32 29 42
  S line 47 32 47 42
@internet "Internet" network 48x48 text=below aspect=fixed outline=ellipse tags="web globus welt www"
  F circle 24 24 21
  S ellipse 24 24 9 21
  S line 3 24 45 24
  S path M7 13 Q24 19 41 13
  S path M7 35 Q24 29 41 35
@wifi "Wi-Fi" network 48x40 text=below aspect=fixed tags="wlan funk access point drahtlos"
  D circle 24 34 3
  S path M18.34 28.34 A8 8 0 0 1 29.66 28.34
  S path M13.39 23.39 A15 15 0 0 1 34.61 23.39
  S path M8.44 18.44 A22 22 0 0 1 39.56 18.44
@printer "Printer" network 52x48 text=below aspect=fixed tags="drucker"
  F rect 14 2 24 14 1
  F rect 2 14 48 22 3
  F rect 13 28 26 18 1
  S line 18 34 34 34
  S line 18 39 30 39
  D circle 43 20 1.6
@storage "Storage" network 52x48 text=below aspect=fixed tags="speicher nas festplatte san disk"
  F rect 2 2 48 13 2
  F rect 2 17.5 48 13 2
  F rect 2 33 48 13 2
  D circle 8.5 8.5 1.6
  D circle 8.5 24 1.6
  D circle 8.5 39.5 1.6
  S line 30 8.5 44 8.5
  S line 30 24 44 24
  S line 30 39.5 44 39.5
@loadbalancer "Load balancer" network 56x40 text=below aspect=fixed tags="lastverteiler verteiler proxy"
  F rect 2 2 52 36 5
  S line 9 20 22 20
  S pline 22,20 31,11 43,11
  S line 22 20 43 20
  S pline 22,20 31,29 43,29
  D poly 42,7.5 48,11 42,14.5
  D poly 42,16.5 48,20 42,23.5
  D poly 42,25.5 48,29 42,32.5
  D circle 9 20 2.4
@users "Group" network 56x46 text=below aspect=fixed tags="gruppe team benutzer nutzer personen"
  F circle 37 12 7.5
  F path M24 40 Q24 24 37 24 Q50 24 50 40 Z
  F circle 21 15 8.5
  F path M5 44 Q5 27 21 27 Q37 27 37 44 Z
@user "Person" network 44x48 text=below aspect=fixed tags="benutzer nutzer kunde mensch"
  F circle 22 13 10
  F path M4 46 Q4 27 22 27 Q40 27 40 46 Z
@lock "Lock" network 40x48 text=below aspect=fixed tags="schloss sicherheit passwort verschlüsselung"
  S path M12 22 L12 14 A8 8 0 0 1 28 14 L28 22
  F rect 5 21 30 25 4
  D circle 20 31 3
  S line 20 33 20 39
@mail "Mail" network 52x38 text=below aspect=fixed tags="email e-mail brief nachricht"
  F rect 2 2 48 34 3
  S pline 3,4 26,22 49,4
@cpu "Chip" network 48x48 text=below aspect=fixed tags="prozessor cpu mikrocontroller"
  S line 16 3 16 10
  S line 24 3 24 10
  S line 32 3 32 10
  S line 16 38 16 45
  S line 24 38 24 45
  S line 32 38 32 45
  S line 3 16 10 16
  S line 3 24 10 24
  S line 3 32 10 32
  S line 38 16 45 16
  S line 38 24 45 24
  S line 38 32 45 32
  F rect 10 10 28 28 3
  S rect 17 17 14 14 1
@container "Container" software 48x48 text=below aspect=fixed tags="docker paket box würfel"
  F poly 24,3 44,13 44,35 24,45 4,35 4,13
  S pline 4,13 24,23 44,13
  S line 24 23 24 45
@gear "Service" software 48x48 text=below aspect=fixed outline=ellipse tags="zahnrad einstellungen dienst prozess"
  F poly 19.18,8.22 20.56,2.27 27.44,2.27 28.82,8.22 31.75,9.43 36.93,6.2 41.8,11.07 38.57,16.25 39.78,19.18 45.73,20.56 45.73,27.44 39.78,28.82 38.57,31.75 41.8,36.93 36.93,41.8 31.75,38.57 28.82,39.78 27.44,45.73 20.56,45.73 19.18,39.78 16.25,38.57 11.07,41.8 6.2,36.93 9.43,31.75 8.22,28.82 2.27,27.44 2.27,20.56 8.22,19.18 9.43,16.25 6.2,11.07 11.07,6.2 16.25,9.43
  S circle 24 24 7
@queue "Queue" software 64x28 text=below aspect=fixed tags="warteschlange nachrichten kafka"
  F rect 2 2 60 24 4
  S line 17 2 17 26
  S line 32 2 32 26
  S line 47 2 47 26
@function "Function" software 48x48 text=below aspect=fixed tags="lambda funktion serverless"
  F rect 3 3 42 42 8
  T 24 25 26 "λ"
@code "Code" software 52x40 text=below aspect=fixed tags="quelltext programm entwicklung"
  F rect 2 2 48 36 4
  S pline 18,13 11,20 18,27
  S pline 34,13 41,20 34,27
  S line 29 11 23 29
@terminal "Terminal" software 52x40 text=below aspect=fixed tags="konsole shell kommandozeile bash"
  F rect 2 2 48 36 4
  S line 2 10 50 10
  D circle 7 6 1.3
  D circle 11.5 6 1.3
  D circle 16 6 1.3
  S pline 10,17 16,22 10,27
  S line 20 28 32 28
@browser "Browser" software 56x44 text=below aspect=fixed tags="webseite website internet"
  F rect 2 2 52 40 3
  S line 2 12 54 12
  D circle 8 7 1.5
  D circle 13 7 1.5
  D circle 18 7 1.5
  S rect 24 4.5 26 5 2.5
@file "File" software 40x50 text=below aspect=fixed tags="datei dokument"
  F path M4 2 L26 2 L36 12 L36 48 L4 48 Z
  S pline 26,2 26,12 36,12
  S line 10 22 30 22
  S line 10 29 30 29
  S line 10 36 24 36
@folder "Folder" software 52x42 text=below aspect=fixed tags="ordner verzeichnis"
  F path M2 6 Q2 3 5 3 L18 3 L22 8 L47 8 Q50 8 50 11 L50 37 Q50 40 47 40 L5 40 Q2 40 2 37 Z
  S line 2 14 50 14
@shield "Security" software 44x52 text=below aspect=fixed tags="schutz sicherheit schild"
  F path M22 2 L40 9 L40 24 Q40 41 22 50 Q4 41 4 24 L4 9 Z
  S pline 14,26 20,32 31,19
@bucket "Bucket" software 48x50 text=below aspect=fixed tags="speicher eimer objektspeicher s3"
  F path M5 9 L43 9 L38 45 Q24 50 10 45 Z
  F ellipse 24 9 19 6
@api "API" software 56x32 text=below aspect=fixed tags="schnittstelle rest endpoint"
  F rect 2 2 52 28 999
  T 28 16 14 "API"
@analytics "Chart" software 48x44 text=below aspect=fixed tags="diagramm statistik auswertung dashboard"
  F rect 2 2 44 40 4
  D rect 9 24 6 12 1
  D rect 18 17 6 19 1
  D rect 27 21 6 15 1
  D rect 36 11 6 25 1
@stadium "Start / end" flow 120x50 tags="start ende terminator anfang"
  F rect 0 0 120 50 999
@manual-input "Manual input" flow 120x60 text=6,20,108,36 tags="eingabe manuell"
  F poly 0,18 120,0 120,60 0,60
@manual-op "Manual operation" flow 120x60 text=22,4,76,52 tags="manuell vorgang"
  F poly 0,0 120,0 100,60 20,60
@delay "Delay" flow 100x60 text=4,4,82,52 tags="verzögerung warten"
  F path M0 0 L70 0 A30 30 0 0 1 70 60 L0 60 Z
@display "Display" flow 120x60 text=22,4,86,52 tags="anzeige bildschirm"
  F path M0 30 L20 0 L95 0 Q120 0 120 30 Q120 60 95 60 L20 60 Z
@predefined "Predefined process" flow 120x60 text=14,4,92,52 tags="unterprogramm vordefiniert subroutine"
  F rect 0 0 120 60 0
  S line 12 0 12 60
  S line 108 0 108 60
@multi-doc "Documents" flow 130x80 text=6,20,98,44 tags="dokumente mehrere stapel"
  F path M20 0 L130 0 L130 54 C102.5 42 47.5 66 20 54 Z
  F path M10 7 L120 7 L120 61 C92.5 49 37.5 73 10 61 Z
  F path M0 14 L110 14 L110 68 C82.5 56 27.5 80 0 68 Z
@stored-data "Stored data" flow 120x60 text=22,4,82,52 tags="gespeicherte daten speicher"
  F path M20 0 L120 0 A20 30 0 0 0 120 60 L20 60 A20 30 0 0 1 20 0 Z
@internal-storage "Internal storage" flow 100x70 text=16,16,80,50 tags="speicher intern"
  F rect 0 0 100 70 0
  S line 14 0 14 70
  S line 0 14 100 14
@offpage "Off-page link" flow 60x60 text=4,4,52,34 tags="verbinder seite übergang"
  F poly 0,0 60,0 60,40 30,60 0,40
@merge "Merge" flow 60x50 text=6,3,48,22 tags="zusammenführen dreieck"
  F poly 0,0 60,0 30,50
@loop-limit "Loop limit" flow 120x60 tags="schleife grenze"
  F poly 14,0 106,0 120,14 120,60 0,60 0,14
@card "Card" flow 100x60 tags="karte lochkarte"
  F poly 16,0 100,0 100,60 0,60 0,16
@summing "Summing junction" flow 50x50 text=below aspect=fixed outline=ellipse tags="summe kreuzung"
  F circle 25 25 23
  S line 8.74 8.74 41.26 41.26
  S line 41.26 8.74 8.74 41.26
@or "Or" flow 50x50 text=below aspect=fixed outline=ellipse tags="oder verzweigung"
  F circle 25 25 23
  S line 25 2 25 48
  S line 2 25 48 25
@class "Class" uml 160x110 text=0,0,160,28 tags="klasse objekt"
  F rect 0 0 160 110 0
  S line 0 28 160 28
  S line 0 70 160 70
@interface "Interface" uml 70x40 text=below aspect=fixed tags="schnittstelle lollipop"
  S line 0 20 44 20
  F circle 56 20 12
@component "Component" uml 140x80 text=32,4,104,72 tags="komponente modul"
  F rect 14 0 126 80 4
  F rect 0 14 28 14 2
  F rect 0 52 28 14 2
@package "Package" uml 150x100 text=6,22,138,72 tags="paket namensraum"
  F rect 0 0 60 18 0
  F rect 0 18 150 82 0
@node "Node" uml 150x100 text=4,20,126,76 tags="knoten server gerät deployment"
  F poly 0,16 16,0 150,0 150,84 134,100 0,100
  S pline 0,16 134,16 150,0
  S line 134 16 134 100
@initial "Initial state" uml 30x30 text=below aspect=fixed outline=ellipse tags="start anfang zustand"
  D circle 15 15 13
@final "Final state" uml 30x30 text=below aspect=fixed outline=ellipse tags="ende zustand"
  F circle 15 15 13
  D circle 15 15 8
@fork "Fork / join" uml 120x10 text=below tags="gabelung parallel balken synchronisation"
  D rect 0 0 120 10 2
@lifeline "Lifeline" uml 120x200 text=0,0,120,40 tags="lebenslinie sequenz"
  F rect 0 0 120 40 3
  S line 60 40 60 200
@signal-send "Send signal" uml 120x50 text=4,4,92,42 tags="senden signal"
  F poly 0,0 100,0 120,25 100,50 0,50
@signal-receive "Receive signal" uml 120x50 text=22,4,94,42 tags="empfangen signal"
  F poly 0,0 120,0 120,50 0,50 20,25
@resistor "Resistor" electric 80x24 text=below style=line aspect=fixed tags="widerstand ohm"
  S line 0 12 20 12
  F rect 20 4 40 16 0
  S line 60 12 80 12
@capacitor "Capacitor" electric 60x40 text=below style=line aspect=fixed tags="kondensator kapazität"
  S line 0 20 26 20
  S line 26 4 26 36
  S line 34 4 34 36
  S line 34 20 60 20
@inductor "Coil" electric 80x20 text=below style=line aspect=fixed tags="spule induktivität drossel"
  S line 0 10 12 10
  S path M12 10 A7 7 0 0 1 26 10 A7 7 0 0 1 40 10 A7 7 0 0 1 54 10 A7 7 0 0 1 68 10
  S line 68 10 80 10
@diode "Diode" electric 80x32 text=below style=line aspect=fixed tags="diode gleichrichter"
  S line 0 16 24 16
  D poly 24,4 24,28 50,16
  S line 50 4 50 28
  S line 50 16 80 16
@led "LED" electric 80x56 text=below style=line aspect=fixed tags="leuchtdiode licht"
  S line 0 28 24 28
  D poly 24,16 24,40 50,28
  S line 50 16 50 40
  S line 50 28 80 28
  S line 32 12 39.5 4.5
  D poly 41.5,2.5 39.38,8.86 35.14,4.62
  S line 42 14 49.5 6.5
  D poly 51.5,4.5 49.38,10.86 45.14,6.62
@transistor "Transistor" electric 64x64 text=below style=line aspect=fixed tags="transistor npn bipolar"
  S circle 32 32 22
  S line 0 32 18 32
  D rect 18 18 3 28 0
  S line 21 26 32 18
  S line 32 18 32 0
  S line 21 38 32 46
  S line 32 46 32 64
  D poly 32,46 24.46,44.47 28.22,39.29
@battery "Battery" electric 64x40 text=below style=line aspect=fixed tags="batterie akku zelle"
  S line 0 20 26 20
  S line 26 4 26 36
  D rect 33 11 4 18 0
  S line 37 20 64 20
  T 18 7 10 "+"
@source "Voltage source" electric 60x60 text=below style=line aspect=fixed tags="spannungsquelle quelle gleichspannung"
  F circle 30 30 18
  S line 0 30 60 30
@ac "AC source" electric 60x60 text=below style=line aspect=fixed tags="wechselspannung wechselstrom generator"
  S line 0 30 12 30
  F circle 30 30 18
  S line 48 30 60 30
  S path M19 30 Q24.5 20 30 30 Q35.5 40 41 30
@ground "Ground" electric 40x36 text=below style=line aspect=fixed tags="masse erde erdung gnd"
  S line 20 0 20 16
  S line 6 16 34 16
  S line 11 23 29 23
  S line 16 30 24 30
@lamp "Lamp" electric 60x40 text=below style=line aspect=fixed tags="lampe leuchte glühlampe"
  S line 0 20 12 20
  F circle 30 20 18
  S line 17.27 7.27 42.73 32.73
  S line 17.27 32.73 42.73 7.27
  S line 48 20 60 20
@fuse "Fuse" electric 80x24 text=below style=line aspect=fixed tags="sicherung schmelzsicherung"
  F rect 20 5 40 14 0
  S line 0 12 80 12
@contact "Switch" electric 80x28 text=below style=line aspect=fixed tags="schalter taster kontakt schließer"
  S line 0 14 21.5 14
  D circle 24 14 2.5
  S line 24 14 55 1
  D circle 58 14 2.5
  S line 60.5 14 80 14
@motor "Motor" electric 60x60 text=below style=line aspect=fixed tags="motor antrieb"
  S line 0 30 12 30
  F circle 30 30 18
  S line 48 30 60 30
  T 30 30 18 "M"
@antenna "Antenna" electric 40x48 text=below style=line aspect=fixed tags="antenne funk"
  S pline 6,2 20,16 34,2
  S line 20 2 20 48
@ic "IC" electric 84x64 text=18,14,48,40 style=line aspect=fixed tags="chip baustein schaltkreis mikrocontroller"
  S line 0 14 14 14
  S line 0 32 14 32
  S line 0 50 14 50
  S line 70 14 84 14
  S line 70 32 84 32
  S line 70 50 84 50
  F rect 14 4 56 56 2
  S path M36 4 A6 6 0 0 0 48 4
@and-gate "AND gate" electric 80x50 text=below style=line aspect=fixed tags="und gatter logik"
  S line 0 15 20 15
  S line 0 35 20 35
  F path M20 5 L42 5 A20 20 0 0 1 42 45 L20 45 Z
  S line 62 25 80 25
@or-gate "OR gate" electric 80x50 text=below style=line aspect=fixed tags="oder gatter logik"
  S line 0 15 22 15
  S line 0 35 22 35
  F path M18 5 Q40 5 62 25 Q40 45 18 45 Q28 25 18 5 Z
  S line 62 25 80 25
@xor-gate "XOR gate" electric 80x50 text=below style=line aspect=fixed tags="exklusiv oder gatter logik"
  S line 0 15 15.5 15
  S line 0 35 15.5 35
  S path M12 5 Q22 25 12 45
  F path M18 5 Q40 5 62 25 Q40 45 18 45 Q28 25 18 5 Z
  S line 62 25 80 25
@not-gate "NOT gate" electric 80x40 text=below style=line aspect=fixed tags="nicht inverter gatter logik"
  S line 0 20 18 20
  F poly 18,4 18,36 54,20
  F circle 58 20 4
  S line 62 20 80 20
@nand-gate "NAND gate" electric 80x50 text=below style=line aspect=fixed tags="nand gatter logik"
  S line 0 15 20 15
  S line 0 35 20 35
  F path M20 5 L40 5 A20 20 0 0 1 40 45 L20 45 Z
  F circle 64 25 4
  S line 68 25 80 25
@nor-gate "NOR gate" electric 80x50 text=below style=line aspect=fixed tags="nor gatter logik"
  S line 0 15 22 15
  S line 0 35 22 35
  F path M18 5 Q38 5 60 25 Q38 45 18 45 Q28 25 18 5 Z
  F circle 64 25 4
  S line 68 25 80 25
@and-iec "AND (IEC)" electric 70x60 text=below style=line aspect=fixed tags="und din gatter logik iec"
  S line 0 18 15 18
  S line 0 42 15 42
  F rect 15 4 40 52 0
  T 35 20 16 "&"
  S line 55 30 70 30
@or-iec "OR (IEC)" electric 70x60 text=below style=line aspect=fixed tags="oder din gatter logik iec"
  S line 0 18 15 18
  S line 0 42 15 42
  F rect 15 4 40 52 0
  T 35 20 16 "≥1"
  S line 55 30 70 30
@xor-iec "XOR (IEC)" electric 70x60 text=below style=line aspect=fixed tags="exklusiv oder din gatter logik iec"
  S line 0 18 15 18
  S line 0 42 15 42
  F rect 15 4 40 52 0
  T 35 20 16 "=1"
  S line 55 30 70 30
@not-iec "NOT (IEC)" electric 70x60 text=below style=line aspect=fixed tags="nicht inverter din gatter logik iec"
  S line 0 30 15 30
  F rect 15 4 40 52 0
  T 35 20 16 "1"
  F circle 59 30 4
  S line 63 30 70 30
@arrow-right "Arrow right" signs 100x50 text=4,12,72,26 tags="pfeil rechts weiter"
  F poly 0,15 64,15 64,0 100,25 64,50 64,35 0,35
@arrow-left "Arrow left" signs 100x50 text=24,12,72,26 tags="pfeil links zurück"
  F poly 100,15 36,15 36,0 0,25 36,50 36,35 100,35
@arrow-up "Arrow up" signs 50x100 text=4,40,42,56 tags="pfeil oben hoch"
  F poly 15,100 15,36 0,36 25,0 50,36 35,36 35,100
@arrow-down "Arrow down" signs 50x100 text=4,4,42,56 tags="pfeil unten runter"
  F poly 15,0 15,64 0,64 25,100 50,64 35,64 35,0
@arrow-both "Double arrow" signs 120x50 text=28,12,64,26 tags="pfeil beide doppelpfeil austausch"
  F poly 0,25 30,0 30,15 90,15 90,0 120,25 90,50 90,35 30,35 30,50
@chevron "Step" signs 100x50 text=26,6,48,38 tags="schritt chevron prozess phase"
  F poly 0,0 76,0 100,25 76,50 0,50 24,25
@star "Star" signs 50x48 text=below aspect=fixed tags="stern favorit bewertung"
  F poly 25,2 30.88,17.91 47.83,18.58 34.51,29.09 39.11,45.42 25,36 10.89,45.42 15.49,29.09 2.17,18.58 19.12,17.91
@check "Check" signs 48x48 text=below aspect=fixed outline=ellipse tags="haken ok erledigt richtig"
  F circle 24 24 22
  S pline 13,25 21,33 35,16
@cross-mark "Cross" signs 48x48 text=below aspect=fixed outline=ellipse tags="kreuz fehler falsch nein"
  F circle 24 24 22
  S line 16 16 32 32
  S line 32 16 16 32
@warning "Warning" signs 52x46 text=below aspect=fixed tags="warnung achtung gefahr"
  F poly 26,2 50,44 2,44
  S line 26 16 26 30
  D circle 26 37 2.2
@info "Info" signs 48x48 text=below aspect=fixed outline=ellipse tags="hinweis information"
  F circle 24 24 22
  D circle 24 14 2.6
  S line 24 21 24 36
@question "Question" signs 48x48 text=below aspect=fixed outline=ellipse tags="frage hilfe unklar"
  F circle 24 24 22
  T 24 25 26 "?"
@lightning "Lightning" signs 40x56 text=below aspect=fixed tags="blitz strom energie schnell"
  F poly 26,2 6,32 19,32 14,54 34,22 21,22
@clock "Clock" signs 48x48 text=below aspect=fixed outline=ellipse tags="uhr zeit dauer"
  F circle 24 24 22
  S pline 24,11 24,24 33,29
@calendar "Calendar" signs 48x48 text=below aspect=fixed tags="kalender datum termin"
  F rect 3 7 42 38 4
  S line 3 17 45 17
  S line 14 3 14 11
  S line 34 3 34 11
  D rect 10 23 7 6 1
  D rect 20.5 23 7 6 1
  D rect 31 23 7 6 1
  D rect 10 33 7 6 1
  D rect 20.5 33 7 6 1
@pin "Location" signs 40x52 text=below aspect=fixed tags="ort standort karte pin marker"
  F path M20 50 Q4 31 4 19 A16 16 0 0 1 36 19 Q36 31 20 50 Z
  S circle 20 19 6
@flag "Flag" signs 44x52 text=below aspect=fixed tags="flagge ziel meilenstein"
  S line 6 2 6 50
  F path M6 4 L38 4 L31 14 L38 24 L6 24 Z
@heart "Heart" signs 50x46 text=below aspect=fixed tags="herz liebe gesundheit"
  F path M25 44 Q2 28 2 15 A12 12 0 0 1 25 10 A12 12 0 0 1 48 15 Q48 28 25 44 Z
@callout "Speech bubble" signs 120x80 text=6,4,108,52 tags="sprechblase kommentar zitat"
  F path M10 0 L110 0 Q120 0 120 10 L120 50 Q120 60 110 60 L44 60 L26 78 L30 60 L10 60 Q0 60 0 50 L0 10 Q0 0 10 0 Z
@plus "Plus" signs 48x48 text=below aspect=fixed tags="plus hinzufügen neu"
  F poly 18,4 30,4 30,18 44,18 44,30 30,30 30,44 18,44 18,30 4,30 4,18 18,18
@bulb "Idea" signs 40x52 text=below aspect=fixed tags="idee glühbirne einfall"
  F path M20 2 A15 15 0 0 1 29 29 Q27 32 27 38 L13 38 Q13 32 11 29 A15 15 0 0 1 20 2 Z
  S line 14 43 26 43
  S line 16 48 24 48
@home "Home" signs 48x46 text=below aspect=fixed tags="haus start zuhause"
  F poly 24,3 45,22 39,22 39,43 9,43 9,22 3,22
  S rect 20 29 8 14 0
@search "Search" signs 48x48 text=below aspect=fixed tags="suche lupe finden"
  S line 30 30 44 44
  F circle 20 20 15
@@END SYMBOLS@@
`;

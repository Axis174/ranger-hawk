# Fonts

Served from this site so the app loads no files from Google. Latin subset, woff2, as published by Google Fonts. All three families are licensed under the SIL Open Font License 1.1 (https://openfontlicense.org).

- Big Shoulders Display (one variable file, cut to weights 700-800, version 2.002): the google/fonts family `ofl/bigshouldersdisplay`, not the merged "Big Shoulders" family added in 2025. Copyright 2019 The Big Shoulders Project Authors (https://github.com/xotypeco/big_shoulders)
- Hanken Grotesk (one variable file, cut to weights 400-700, version 3.013) - Copyright 2021 The Hanken Grotesk Project Authors (https://github.com/marcologous/hanken-grotesk)
- IBM Plex Mono 400, 500, 600 - Copyright IBM Corp. (https://github.com/IBM/plex)

The two variable files were cut from the Google Fonts latin files with fontTools' instancer (`instantiateVariableFont`, weight axis limited to the range above); no glyph was added or removed. Zilla Slab and Public Sans, the faces before v60, are no longer served.

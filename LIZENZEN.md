# Verwendete Bausteine

- Spracherkennung: [NVIDIA Canary 180M Flash](https://huggingface.co/nvidia/canary-180m-flash), CC BY 4.0, als ONNX (int8) aus dem Projekt [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), Decoder für mehr Tempo in zwei Teile getrennt, Gewichte unverändert.
- Satzende: [Silero VAD](https://github.com/snakers4/silero-vad), MIT.
- Stimmabdruck: CAM++ aus [WeSpeaker](https://github.com/wenet-e2e/wespeaker), Apache 2.0, trainiert mit VoxCeleb (CC BY 4.0).
- Übersetzung: [Firefox Translations](https://github.com/mozilla/translations), Modelle Deutsch/Englisch und Spanisch/Englisch, MPL 2.0 (`vendor/LICENSE-mozilla.txt`), aus den npm-Paketen `@langle/mt-…`. In ONNX umgewandelt, Gewichte unverändert.
- Entrauschen der Stimmaufnahme: [GTCRN](https://github.com/Xiaobin-Rong/gtcrn), MIT, als ONNX aus sherpa-onnx.
- Satzende am Tonfall: [Smart Turn v3.2](https://github.com/pipecat-ai/smart-turn), BSD 2-Clause, Copyright (c) 2024–2025, Daily, Gewichte unverändert, eine innere Schicht zusätzlich ausgegeben. Darauf sitzt ein eigener kleiner Zusatz (`satzende-2.kopf`), trainiert mit [FLEURS](https://huggingface.co/datasets/google/fleurs) (Google, CC BY 4.0) und [Smart Turn Data v3.2](https://huggingface.co/datasets/pipecat-ai/smart-turn-data-v3.2-test) (Daily, CC BY 4.0). Merkmale dafür: `vendor/turn-features.js` aus [@timstewartj/smart-turn](https://www.npmjs.com/package/@timstewartj/smart-turn), MIT.
- Stimmen: [Kyutai Pocket TTS](https://huggingface.co/kyutai/pocket-tts), CC BY 4.0, Fassungen `german`, `english_2026-04` und `spanish` als ONNX (int8) von [KevinAHM](https://huggingface.co/KevinAHM/pocket-tts-onnx), Dateien nur in Teile zerlegt. Die deutsche Sprecherin oder der deutsche Sprecher ist künstlich, erzeugt mit [Supertonic 3](https://huggingface.co/Supertone/supertonic-3) (OpenRAIL-M). Fremde Stimmen nur mit Einwilligung nachbilden.
- [onnxruntime-web](https://github.com/microsoft/onnxruntime), MIT, Copyright (c) Microsoft Corporation.
- `vendor/mel.js` aus [parakeet.js](https://github.com/ysdede/parakeet.js), MIT.
- `vendor/pocket-tts.js` aus [pocket-tts-fast](https://github.com/ahk-d/pocket-tts-fast), MIT, teils nach [pocket-tts-js](https://github.com/vlapky/pocket-tts-js) (MIT, Copyright (c) 2026 vlapky).

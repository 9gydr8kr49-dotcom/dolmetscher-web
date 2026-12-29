# Verwendete Bausteine

- Spracherkennung: [NVIDIA Canary 180M Flash](https://huggingface.co/nvidia/canary-180m-flash), CC BY 4.0, als ONNX (int8) aus dem Projekt [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), Decoder für mehr Tempo in zwei Teile getrennt, Gewichte unverändert.
- Satzende: [Silero VAD](https://github.com/snakers4/silero-vad), MIT.
- Stimmabdruck: CAM++ aus [WeSpeaker](https://github.com/wenet-e2e/wespeaker), Apache 2.0, trainiert mit VoxCeleb (CC BY 4.0).
- Übersetzung: [Firefox Translations](https://github.com/mozilla/translations), Modelle Deutsch/Englisch, MPL 2.0, unverändert. Rechenkern: [bergamot-translator](https://github.com/browsermt/bergamot-translator), MPL 2.0, über das npm-Paket `@anylang/bergamot-wasm`.
- Stimme: [Kyutai Pocket TTS](https://huggingface.co/kyutai/pocket-tts), CC BY 4.0, ONNX-Fassung von [KevinAHM](https://github.com/KevinAHM/pocket-tts-onnx-export) und sherpa-onnx, Dateien in Teile zerlegt, am Stimm-Encoder die feste Längenbegrenzung entfernt. Nur mit eigener Stimme oder Einwilligung verwenden.
- Deutsche Stimme fürs Ohr: [Supertonic 3](https://huggingface.co/Supertone/supertonic-3) von Supertone, Code MIT, Modell OpenRAIL-M, ONNX-Fassung (int8) aus sherpa-onnx, unverändert.
- Entrauschen der Stimmaufnahme: [GTCRN](https://github.com/Xiaobin-Rong/gtcrn), MIT, als ONNX aus sherpa-onnx.
- Satzende am Tonfall: [Smart Turn v3.2](https://github.com/pipecat-ai/smart-turn), BSD 2-Clause, Copyright (c) 2024–2025, Daily, unverändert. Merkmale dafür: `vendor/turn-features.js` aus [@timstewartj/smart-turn](https://www.npmjs.com/package/@timstewartj/smart-turn), MIT.
- [onnxruntime-web](https://github.com/microsoft/onnxruntime), MIT, Copyright (c) Microsoft Corporation.
- `vendor/mel.js` aus [parakeet.js](https://github.com/ysdede/parakeet.js), MIT.
- `vendor/pocket-tts.js` aus [pocket-tts-fast](https://github.com/ahk-d/pocket-tts-fast), MIT, teils nach [pocket-tts-js](https://github.com/vlapky/pocket-tts-js) (MIT, Copyright (c) 2026 vlapky).

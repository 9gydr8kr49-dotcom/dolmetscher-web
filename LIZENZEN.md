# Verwendete Bausteine

- Spracherkennung: [NVIDIA Canary 180M Flash](https://huggingface.co/nvidia/canary-180m-flash), CC BY 4.0, als ONNX (int8) aus dem Projekt [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), Dateien nur in Teile zerlegt.
- Übersetzung: [Firefox Translations](https://github.com/mozilla/translations), Modelle Deutsch/Englisch, MPL 2.0, unverändert. Rechenkern: [bergamot-translator](https://github.com/browsermt/bergamot-translator), MPL 2.0, über das npm-Paket `@anylang/bergamot-wasm`.
- Stimme: [Kyutai Pocket TTS](https://huggingface.co/kyutai/pocket-tts), CC BY 4.0, ONNX-Fassung von [KevinAHM](https://github.com/KevinAHM/pocket-tts-onnx-export) und sherpa-onnx, Dateien nur in Teile zerlegt. Nur mit eigener Stimme oder Einwilligung verwenden.
- [onnxruntime-web](https://github.com/microsoft/onnxruntime), MIT, Copyright (c) Microsoft Corporation.
- `vendor/mel.js` aus [parakeet.js](https://github.com/ysdede/parakeet.js), MIT.
- `vendor/pocket-tts.js` aus [pocket-tts-fast](https://github.com/ahk-d/pocket-tts-fast), MIT, teils nach [pocket-tts-js](https://github.com/vlapky/pocket-tts-js) (MIT, Copyright (c) 2026 vlapky).

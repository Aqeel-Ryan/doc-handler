# PP-OCRv5 model files (local reading, decision 70, round 5.1)

The second local reader (`packages/vision/src/local-ocr-ppocr.ts`) reads text and word boxes from images on our own server with PaddleOCR PP-OCRv5, the official ONNX exports, run by ONNX Runtime for Node (`onnxruntime-node`, MIT, https://github.com/microsoft/onnxruntime/blob/main/LICENSE) in our own process. It loads these files from this folder and nothing else; nothing is fetched at run time (`packages/vision/test/local-ocr-joined.unit.test.ts` runs it with every network call blocked). Chosen by measurement: `docs/records/LOCAL-READER-COMPARE.md`.

| file | source | sha256 | size |
|---|---|---|---|
| `PP-OCRv5_mobile_det_onnx/inference.onnx` | https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx | `a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d` | 4.8 MB |
| `PP-OCRv5_mobile_det_onnx/inference.yml` | same | `98069072e1b6b37d727fd9d9f11725faa46d6ea0de012f2ed26caea011c37699` | 1 KB |
| `en_PP-OCRv5_mobile_rec_onnx/inference.onnx` | https://huggingface.co/PaddlePaddle/en_PP-OCRv5_mobile_rec_onnx | `b5f833dfc5d0eb71da397b4efa06ebeee9b431b690a47d6af40d77d8eabc557f` | 7.8 MB |
| `en_PP-OCRv5_mobile_rec_onnx/inference.yml` | same | `27e91d0582f40168aa218303c76e184bc78fa7a5d105aad0cfbad8458b441067` | 4 KB |
| `arabic_PP-OCRv5_mobile_rec_onnx/inference.onnx` | https://huggingface.co/PaddlePaddle/arabic_PP-OCRv5_mobile_rec_onnx | `799113ebf267fbe742deb99eb36e8d42c9ddc5291ceacf92add41b4d52a59110` | 8.0 MB |
| `arabic_PP-OCRv5_mobile_rec_onnx/inference.yml` | same | `21368419e6c016c31db55d316d59e11c128e1913e6e6fe10287084710043d3a6` | 6 KB |

Licence: Apache 2.0 (https://github.com/PaddlePaddle/PaddleOCR/blob/main/LICENSE; each model card: apache-2.0). Downloaded 9 Dec 2026 from `https://huggingface.co/PaddlePaddle/<folder>/resolve/main/<file>`. The `inference.yml` of a recognizer holds its character list (read at start).

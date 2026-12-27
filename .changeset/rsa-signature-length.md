---
"cerojs": patch
---

`Signature.verify`, `Jwt.verify` and `X509.verify` refuse an RSA-PSS signature that lost its leading zero, which Node takes.

# Buffers and Encoding

:::goals
- Explain bytes, characters and encodings
- Work with Buffer
- Use Base64, hex and hashes correctly
- Read a binary format
:::

## Everything is numbers

:::eli10 A secret code
You and a friend agree: A = 1, B = 2, C = 3. You write "2 1 4", and your friend reads "BAD". If your friend uses another table, they read nonsense. An **encoding** is this table. The computer only stores the numbers.
:::

A **byte** is a number from 0 to 255. Files, pictures and network messages are rows of bytes. In Node.js, a **Buffer** holds them:

```js
const b = Buffer.from("Tea €", "utf8");
console.log(b);
console.log("characters:", "Tea €".length, "| bytes:", b.length, "| first byte:", b[0]);
console.log(b.toString("utf8"), "|", b.toString("latin1").length, "wrong characters with the wrong table");
```

```text
<Buffer 54 65 61 20 e2 82 ac>
characters: 5 | bytes: 7 | first byte: 84
Tea € | 7 wrong characters with the wrong table
```

**UTF-8** is the standard: normal letters need 1 byte, `ä` 2, `€` 3, emoji 4. Therefore, length in characters and length in bytes are different. For `Content-Length`, bytes count: `Buffer.byteLength(text)`.

```js
const text = "👩‍🚀é";
console.log(text.length, [...text].length, Buffer.byteLength(text));
console.log([...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text)].length, "characters that a person sees");
```

```text
6 4 13
2 characters that a person sees
```

## Creating and combining

```js
const zeros = Buffer.alloc(4);                        // filled with 0
const some = Buffer.from([72, 105]);
const all = Buffer.concat([some, Buffer.from("!"), zeros]);
console.log(all, all.subarray(0, 3).toString());

const part = all.subarray(0, 2);
part[0] = 104;                                        // no copy: changes the original
console.log(all.subarray(0, 3).toString(), Buffer.compare(some, Buffer.from("Hi")) === 0);
```

```text
<Buffer 48 69 21 00 00 00 00> Hi!
hi! true
```

- `Buffer.allocUnsafe` is faster but contains old memory. Only use it if you overwrite it completely at once.
- `subarray` shows a window and does not copy. For a real copy: `Buffer.from(part)`.
- A `Buffer` is a `Uint8Array`. So everything works that you know from the browser.

## Pieces that fall apart

Data come in portions, and a character may be cut in the middle:

```js
const bytes = Buffer.from("a€b");
const [one, two] = [bytes.subarray(0, 2), bytes.subarray(2)];
console.log("wrong:", one.toString() + two.toString());

const decoder = new TextDecoder();
console.log("right:", decoder.decode(one, { stream: true }) + decoder.decode(two, { stream: true }) + decoder.decode());
```

```text
wrong: a���b
right: a€b
```

With streams, `setEncoding("utf8")` takes care of it.

## Base64 and hex

Sometimes bytes have to go through text, for example in JSON or in a header:

```js
import { randomBytes } from "node:crypto";

const data = Buffer.from("tea & mug?>");
console.log(data.toString("hex"));
console.log(data.toString("base64"), data.toString("base64url"));
console.log(Buffer.from("dGVhICYgbXVnPz4", "base64url").toString());
console.log(randomBytes(32).toString("base64url").length, "characters for 32 random bytes");
```

```text
7465612026206d75673f3e
dGVhICYgbXVnPz4= dGVhICYgbXVnPz4
tea & mug?>
43 characters for 32 random bytes
```

| | Size | For |
|---|---|---|
| hex | double | hashes, IDs, debugging |
| base64 | + 33 % | attachments, basic auth |
| base64url | + 33 % | URLs and tokens (no `+ / =`) |

:::warning Base64 is not encryption
Everybody can turn it back. It protects nothing.
:::

## Hashes and signatures

A **hash** is a fingerprint: the same content gives the same value, and nobody can calculate the content back.

```js
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const sha = (x) => createHash("sha256").update(x).digest("hex");
console.log(sha("tea").slice(0, 16), sha("Tea").slice(0, 16));

const sign = (text) => createHmac("sha256", "secret key").update(text).digest();
const check = (text, mac) => mac.length === 32 && timingSafeEqual(sign(text), mac);
const mac = sign("order 7");
console.log(check("order 7", mac), check("order 8", mac));
```

```text
a9f74d1ec36ebdeb 017979e8299034d8
true false
```

- **Hash**: has the file changed? **HMAC**: does it come from somebody who knows the secret?
- Compare secret values with `timingSafeEqual`, not with `===`. Otherwise, the time reveals how many characters were right.
- For **passwords**, SHA-256 is much too fast. There, take Argon2 or scrypt (volume 2, chapter 11).

## Reading a format

Many files say in their first bytes what they are. Do not trust the ending of the name:

```js
const SIGNATURES = [["png", "89504e470d0a1a0a"], ["jpg", "ffd8ff"], ["pdf", "25504446"], ["zip", "504b0304"], ["gif", "47494638"]];
const kindOf = (buffer) => SIGNATURES.find(([, hex]) => buffer.toString("hex", 0, hex.length / 2) === hex)?.[0] ?? "unknown";

console.log(kindOf(Buffer.from("%PDF-1.7")), kindOf(Buffer.from("<script>")));

// a tiny PNG header: width and height stand at fixed places
const png = Buffer.alloc(24);
png.write("89504e470d0a1a0a", "hex");
png.writeUInt32BE(640, 16);
png.writeUInt32BE(480, 20);
console.log(kindOf(png), png.readUInt32BE(16), "x", png.readUInt32BE(20));
```

```text
pdf unknown
png 640 x 480
```

`BE` = *big endian*: the biggest digit first, as we write numbers. `LE` = the other way round. Network formats mostly use BE.

## Practice

:::question Q1. Why is "€".length 1 but the Buffer has 3 bytes?
**Answer:** `length` counts characters in JavaScript. In UTF-8, the euro sign needs three bytes.
:::

:::question Q2. Does Base64 protect a password?
**Answer:** No. It is only another way of writing it, and everybody can turn it back.
:::

:::question Q3. What is the difference between a hash and an HMAC?
**Answer:** Everybody can calculate a hash. An HMAC needs a secret key and so proves where something comes from.
:::

:::question Q4. Why can text get broken when you put portions together?
**Answer:** A character of several bytes can be cut at the border. Decode with `TextDecoder` in stream mode, or first combine all bytes.
:::

:::question Q5. How do you recognise a PNG file safely?
**Answer:** By its first bytes `89 50 4E 47…`, not by the file name or the type that the client claims.
:::

:::exercise Data URL
Write a function that turns a small picture (Buffer) into a data URL, and one back.

**Solution**

```js
const toDataUrl = (buffer, type) => `data:${type};base64,${buffer.toString("base64")}`;
function fromDataUrl(url) {
  const match = /^data:([\w/+.-]+);base64,([A-Za-z0-9+/=]*)$/.exec(url);
  if (!match) throw new Error("not a base64 data URL");
  return { type: match[1], buffer: Buffer.from(match[2], "base64") };
}

const url = toDataUrl(Buffer.from([1, 2, 3, 250]), "image/png");
console.log(url, fromDataUrl(url));
```

```text
data:image/png;base64,AQID+g== { type: 'image/png', buffer: <Buffer 01 02 03 fa> }
```
:::

:::exercise Your own small format
Store a list of temperatures: 2 bytes for the number of values, then 2 bytes each (tenths of a degree, with sign). Compare the size with JSON.

**Solution**

```js
function pack(values) {
  const b = Buffer.alloc(2 + values.length * 2);
  b.writeUInt16BE(values.length, 0);
  values.forEach((v, i) => b.writeInt16BE(Math.round(v * 10), 2 + i * 2));
  return b;
}
const unpack = (b) => Array.from({ length: b.readUInt16BE(0) }, (_, i) => b.readInt16BE(2 + i * 2) / 10);

const values = [21.5, -3.2, 19.9, 20.1];
const b = pack(values);
console.log(b, unpack(b), b.length, "bytes instead of", JSON.stringify(values).length);
```

```text
<Buffer 00 04 00 d7 ff e0 00 c7 00 c9> [ 21.5, -3.2, 19.9, 20.1 ] 10 bytes instead of 21
```

Small and fast, but nobody can read it without the description. For most things, JSON is the better choice.
:::

:::remember
- Text is bytes plus an encoding; the standard is UTF-8.
- `Buffer.from`, `toString`, `concat`, `subarray` (without copying).
- Hex and Base64 are forms of writing, not protection.
- SHA-256 for fingerprints, HMAC for signatures, neither for passwords.
- Recognise file types by their first bytes.
:::

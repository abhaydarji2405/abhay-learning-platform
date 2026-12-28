# HTTP in Depth

:::goals
- Read each part of a request and an answer
- Know the most important headers
- Explain what stateless means
- Compare HTTP/1.1, HTTP/2 and HTTP/3
:::

## Letters with fixed fields

:::eli10 A parcel form
On a parcel there is a form: from, to, content, weight, "handle with care". Everybody in the post office finds each field at once, because the form is always the same. HTTP is such a form for messages between computers.
:::

```text noout
POST /v1/orders?notify=true HTTP/1.1        ← method, path, query, version
Host: api.shop.example                      ← headers
Authorization: Bearer eyJhbGciOi…
Content-Type: application/json
Content-Length: 38
                                            ← empty line
{"items":[{"product_id":7,"quantity":2}]}   ← body
```

```text noout
HTTP/1.1 201 Created                        ← version, status code
Content-Type: application/json
Location: /v1/orders/118
X-Request-ID: 7f3a9c

{"id":118,"status":"new","total_cents":900}
```

That is really all. HTTP/1.1 is text, and you can read it.

## The address in pieces

```python
from urllib.parse import parse_qs, urlsplit

u = urlsplit("https://api.shop.example:443/v1/products?color=red&color=blue&q=t%20shirt#top")
print(u.scheme, u.hostname, u.port, u.path, sep=" | ")
print(parse_qs(u.query), u.fragment)
```

```text
https | api.shop.example | 443 | /v1/products
{'color': ['red', 'blue'], 'q': ['t shirt']} top
```

- The **path** names the thing. The **query** filters, sorts or adjusts.
- Special characters are written as `%20` and so on (*percent encoding*). Always let a library do that.
- The part after `#` never reaches the server.
- Never put secrets in the address: it appears in logs, in the history and in the `Referer` header.

## Headers

| Request header | Meaning |
|---|---|
| `Host` | which website on this server |
| `Accept` | which formats I understand |
| `Accept-Language` | which languages I like |
| `Authorization` | who I am |
| `Content-Type` | format of my body |
| `User-Agent` | which program I am |
| `If-None-Match`, `If-Match` | only if (not) this version |
| `Idempotency-Key` | do this only once |

| Response header | Meaning |
|---|---|
| `Content-Type` | format of the answer |
| `Location` | address of the new or moved thing |
| `Cache-Control`, `ETag` | who may keep it, and its version |
| `Retry-After` | try again after so many seconds |
| `WWW-Authenticate` | how to log in |
| `Set-Cookie` | please keep this and send it back |
| `Vary` | the answer depends on these request headers |

Upper and lower case do not matter in names. Own headers no longer need `X-` at the front; better use a name such as `Shop-Request-Id`.

## Choosing the format

The client says what it wants, and the server chooses. This is called **content negotiation**:

```python
def choose(accept: str, available: list[str]) -> str | None:
    wishes = []
    for part in accept.split(","):
        kind, *params = [p.strip() for p in part.split(";")]
        q = next((float(p[2:]) for p in params if p.startswith("q=")), 1.0)
        wishes.append((q, kind))
    for q, kind in sorted(wishes, reverse=True, key=lambda w: w[0]):
        for a in available:
            if q > 0 and (kind in (a, "*/*") or kind == a.split("/")[0] + "/*"):
                return a
    return None

print(choose("text/csv;q=0.5, application/json", ["application/json", "text/csv"]))
print(choose("application/xml", ["application/json"]), "-> 406 Not Acceptable")
```

```text
application/json
None -> 406 Not Acceptable
```

Most APIs simply always send JSON. That is fine, too.

## Stateless

:::eli10 The forgetful waiter
Imagine a waiter who forgets you after each sentence. So you must say each time: "I am table 5, and I would like the bill." That sounds tiring, but it has an advantage: any other waiter can help you just as well.
:::

HTTP remembers nothing between two requests. Each one must contain everything needed, for example the token that says who you are. Therefore, ten servers can stand next to each other, and it does not matter which one answers. What must be remembered lies in a database, not in the memory of one server.

## HTTPS

HTTPS is HTTP inside an encrypted tunnel (**TLS**). It gives three things: nobody can **read** it on the way, nobody can **change** it, and you really talk to **this** server (certificate). Today, there is no reason for an API without HTTPS. Do not redirect API calls from `http` to `https`: the first request has already sent the token unprotected. Refuse them.

## Versions of HTTP

```mermaid
flowchart TD
  subgraph H1["HTTP/1.1"]
    A1["question 1"] --> A2["answer 1"] --> A3["question 2"] --> A4["answer 2"]
  end
  subgraph H2["HTTP/2 and HTTP/3"]
    B1["questions 1, 2, 3"] --> B2["answers in any order"]
  end
```

| | HTTP/1.1 | HTTP/2 | HTTP/3 |
|---|---|---|---|
| Year | 1997 | 2015 | 2022 |
| Form | text | binary | binary |
| Requests on one line | one after the other | many at the same time | many at the same time |
| Below | TCP | TCP | QUIC over UDP |
| A lost packet | stops this line | stops all streams | stops only one stream |

The meaning (methods, codes, headers) is the same. Usually the proxy speaks HTTP/2 or 3 with the outside and HTTP/1.1 with your app. You do not need to change your code.

## Trying it with curl

```bash
curl -i https://api.shop.example/v1/products/7                    # with headers
curl -X POST https://api.shop.example/v1/orders \
  -H "Content-Type: application/json" -H "Authorization: Bearer $TOKEN" \
  -d '{"items":[{"product_id":7,"quantity":2}]}'
curl -v …                                                          # everything, also TLS
curl -s -o /dev/null -w "%{http_code} %{time_total}s\n" …          # code and time
```

## Practice

:::question Q1. Which parts does a request have?
**Answer:** Method, path with query, version, headers, an empty line, and sometimes a body.
:::

:::question Q2. What does stateless mean, and what is its advantage?
**Answer:** Each request contains everything needed; the server remembers nothing in between. So any server can answer, and it is easy to add more.
:::

:::question Q3. Why should a token never be in the address?
**Answer:** Addresses are stored in logs, browser history and other places, and passed on in the Referer header. Use the Authorization header.
:::

:::question Q4. What is the difference between Accept and Content-Type?
**Answer:** `Accept`: which formats I would like to get. `Content-Type`: which format this body has.
:::

:::question Q5. What does HTTP/2 do better than 1.1?
**Answer:** Many requests share one connection at the same time, and headers are compressed. Methods and codes stay the same.
:::

:::exercise Read the answer
```http
HTTP/1.1 429 Too Many Requests
Content-Type: application/problem+json
Retry-After: 30
```
What does it say, and what does a good client do?

**Solution**

Too many requests in a short time. The body describes the error in the standard format of RFC 9457. A good client waits at least 30 seconds, best with a bit of chance on top, and then tries again. It does not hammer on.
:::

:::exercise Build an address safely
Write code that builds `/search?q=…&page=2` for the search text `salt & pepper=?`.

**Solution**

```python
from urllib.parse import urlencode

print("/search?" + urlencode({"q": "salt & pepper=?", "page": 2}))
```

```text
/search?q=salt+%26+pepper%3D%3F&page=2
```

If you simply glued the text together, `&` would start a new parameter.
:::

:::remember
- Request: method, address, headers, body. Answer: code, headers, body.
- Path names the thing, query adjusts, headers carry information about the message.
- HTTP is stateless: every request stands alone.
- Always HTTPS, never secrets in addresses.
- HTTP/2 and 3 are faster, but mean the same.
:::

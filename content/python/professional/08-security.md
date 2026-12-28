# Writing Secure Python

:::goals
- Recognise dangerous functions and inputs
- Store passwords correctly
- Create tokens and signatures
- Protect files, commands and dependencies
:::

## Never trust the letterbox

:::eli10 The letterbox
Anybody can throw something into your letterbox: letters, advertising, or a banana skin. You do not eat it just because it was in the letterbox. You look at it first. All data from outside is a letterbox.
:::

"Outside" means: form fields, addresses, uploaded files, headers, answers of other servers, even your own database if users can write into it.

## Functions that run foreign code

```python
import ast

user_text = "[1, 2, 3]"
print(ast.literal_eval(user_text))              # only simple values
print(ast.literal_eval("__import__('os').getcwd()"))
```

```text
[1, 2, 3]

ValueError: malformed node or string on line 1: Call(func=Attribute(value=Call(func=Name(...), args=[Constant(...)], keywords=[]), attr='getcwd', ctx=Load()), args=[], keywords=[])
```

| Dangerous with foreign data | Use instead |
|---|---|
| `eval`, `exec` | `ast.literal_eval`, `json.loads`, or a dictionary of allowed actions |
| `pickle.loads` | JSON. **Loading a pickle can run any code.** |
| `yaml.load` | `yaml.safe_load` |
| `subprocess(…, shell=True)` | a list of arguments |
| f-strings with SQL | placeholders |
| f-strings with HTML | a template engine that escapes, such as Jinja2 |

## Files and paths

A user asks for the file `../../etc/passwd`. Check that the result stays inside your folder:

```python
from pathlib import Path

BASE = Path("uploads").resolve()

def safe_path(name):
    path = (BASE / name).resolve()
    if not path.is_relative_to(BASE):
        raise PermissionError(f"not allowed: {name}")
    return path

print(safe_path("photos/cat.jpg").name)
safe_path("../../etc/passwd")
```

```text
cat.jpg

PermissionError: not allowed: ../../etc/passwd
```

For uploads: give files your own names (`uuid4`), limit the size, check the content and not only the extension, and store them outside the folders of your program.

## Passwords

:::eli10 The meat grinder
You can turn meat into minced meat, but never minced meat into a steak. A password hash is such a grinder. To check a password, you grind the new one as well and compare the two heaps.
:::

Never store passwords, not even encrypted. Store a **slow** hash:

```python
import hashlib
import hmac
import os

def hash_password(password: str) -> str:
    salt = os.urandom(16)                             # different for each user
    key = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"{salt.hex()}${key.hex()}"

def verify(password: str, stored: str) -> bool:
    salt, key = (bytes.fromhex(p) for p in stored.split("$"))
    new = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return hmac.compare_digest(new, key)

stored = hash_password("correct horse")
print(verify("correct horse", stored), verify("wrong", stored))
print(stored != hash_password("correct horse"))
```

```text
True False
True
```

- **Salt**: chance that is added, so that equal passwords have different hashes.
- **Slow**: an attacker who steals the table cannot try billions per second. SHA-256 alone is far too fast.
- `compare_digest` always takes the same time, so an attacker learns nothing from the duration.

In real projects, use a package with good defaults:

```python local
from pwdlib import PasswordHash

passwords = PasswordHash.recommended()       # Argon2
h = passwords.hash("correct horse")
print(h.startswith("$argon2id$"), passwords.verify("correct horse", h))
```

```text
True True
```

## Tokens and signatures

```python
import hashlib
import hmac
import secrets

token = secrets.token_urlsafe(32)                    # link to reset a password
print(len(token) >= 43)

KEY = b"a long random secret"

def sign(message: str) -> str:
    mark = hmac.new(KEY, message.encode(), hashlib.sha256).hexdigest()
    return f"{message}.{mark}"

def check(signed: str) -> str | None:
    message, _, mark = signed.rpartition(".")
    good = hmac.new(KEY, message.encode(), hashlib.sha256).hexdigest()
    return message if hmac.compare_digest(mark, good) else None

s = sign("user=7")
print(check(s), check(s.replace("7", "1")))
```

```text
True
user=7 None
```

The signature shows that nobody changed the message. It does not hide it. Signed cookies, JWTs and webhooks work like this. For hiding (encryption), use the package `cryptography`, and never write your own.

## Requests to addresses from users

If your server loads an address that a user has entered, they can enter `http://169.254.169.254/` and reach the inside of your network (SSRF). Allow only known hosts, only `https`, and do not follow redirects without checking them again.

## Secrets

- In environment variables or a secret store, never in the code.
- `.env` belongs into `.gitignore`.
- If a secret ever was in Git, it is no longer secret. **Change it**; deleting the commit is not enough.
- Not in log files, not in error messages, not in addresses.

## Dependencies

```bash
uvx pip-audit                 # known security holes
uv lock --upgrade             # update regularly
uv sync --locked              # checksums are compared
```

Beware of *typosquatting*: packages with almost the same name as a famous one.

## Checklist

1. Is every input checked: type, length, range?
2. Does each query ask "may **this** user see **this** thing"?
3. Are errors shown to users without inner details?
4. Is `debug` off in production?
5. Are there limits for size, time and number of requests?
6. Does the program run without administrator rights?

## Practice

:::question Q1. Why is pickle dangerous?
**Answer:** A pickle may contain instructions that run while it is loaded. Only load pickles that you have made yourself. For exchange, use JSON.
:::

:::question Q2. Why is SHA-256 not right for passwords?
**Answer:** It is too fast. A graphics card tries billions per second. Argon2 and scrypt are slow on purpose and need a lot of memory.
:::

:::question Q3. What is a salt for?
**Answer:** Equal passwords get different hashes. So prepared tables are useless, and an attacker must attack each password alone.
:::

:::question Q4. What does a signature protect against?
**Answer:** Against changes. Anybody can read the message, but only somebody with the key can create a valid signature.
:::

:::question Q5. An API key was committed by accident. What do you do?
**Answer:** Declare it invalid at once and create a new one. Then clean up the history. Robots find keys in public repositories within minutes.
:::

:::exercise Find four holes
```python norun
@app.get("/report")
def report(name, format):
    data = db.execute(f"SELECT * FROM reports WHERE name = '{name}'").fetchone()
    os.system(f"convert {name}.txt {name}.{format}")
    return open(f"/reports/{name}.{format}").read()
```

**Solution**

1. SQL injection through `name`: use a placeholder. 2. A command in `os.system`: use `subprocess.run([...])` with a list. 3. A path such as `../../etc/passwd` in `open`: check with `resolve()` and `is_relative_to`. 4. No check of who is asking: anybody may read each report. In addition, `format` should be compared with a fixed list such as `{"pdf", "html"}`.
:::

:::exercise A link that expires
Create a signed link that is valid for one hour. The time is handed in.

**Solution**

```python
import hashlib
import hmac

KEY = b"secret"

def mark(text):
    return hmac.new(KEY, text.encode(), hashlib.sha256).hexdigest()[:32]

def make_link(path, now, seconds=3600):
    until = now + seconds
    return f"{path}?until={until}&mark={mark(f'{path}|{until}')}"

def valid(path, until, given, now):
    return hmac.compare_digest(mark(f"{path}|{until}"), given) and now <= until

link = make_link("/film.mp4", now=1000)
given = link.split("mark=")[1]
print(valid("/film.mp4", 4600, given, now=2000))
print(valid("/film.mp4", 4600, given, now=5000))
print(valid("/film.mp4", 9999, given, now=5000))
```

```text
True
False
False
```

The end time is part of the signature. In the third call, somebody changed it, and the signature no longer fits. Cloud storage makes its download links in the same way.
:::

:::remember
- Everything from outside is suspicious until it has been checked.
- No `eval`, no foreign pickles, no shell, no SQL from f-strings.
- Passwords: Argon2 through a package, with a salt.
- `secrets` for tokens, `hmac` for signatures, `compare_digest` to compare.
- A leaked secret must be replaced, not only deleted.
:::

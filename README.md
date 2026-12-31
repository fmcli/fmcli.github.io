# fmcli

Chat with the language model built into macOS 27 from your browser, and build commands for it and for other local model servers.

**Use it: https://fmcli.github.io**

## Chat with the Apple model

You need a Mac with Apple silicon, macOS 27 or later, and Apple Intelligence turned on. Check with `fm available`. Then run:

```sh
curl -fsSLO https://fmcli.github.io/fmcli.pl && perl fmcli.pl
```

The helper opens the page from your own Mac at http://127.0.0.1:1977. Press Control-C to stop it. Options: `--port 1978`, `--no-open`, `--dir FOLDER`.

### Why a helper is needed

macOS 27 includes `fm serve`, a Chat Completions server for the model, but it refuses requests that come from websites. `fmcli.pl` starts `fm serve` on a private socket and passes on requests from two places only: https://fmcli.github.io and its own local copy of the page.

- It listens on 127.0.0.1, so other computers can't reach it.
- It checks the `Origin` and `Host` of each request and refuses the rest with a 403.
- It passes on three addresses: `/health`, `/v1/models` and `/v1/chat/completions`.
- It saves and logs nothing. The page doesn't save the chat either.
- It is plain Perl with core modules, which macOS includes.

Safari may block an https page from calling a local address. The local copy works in any browser.

### Analytics

The website uses PostHog to count visits, clicks and a few named actions, such as "message sent". It starts only on fmcli.github.io, so the copy the helper opens has no analytics. Messages, answers, prompts and generated commands are never sent: those parts of the page carry PostHog's `ph-no-capture` class, and `track()` is only given fixed names and numbers.

## Build commands

Enter a model, prompt, instructions and options. Get the same request as:

- `fm respond`, for the Apple model in Terminal
- `curl`, quoted for sh, bash and zsh
- Python, using only the standard library
- JavaScript, using `fetch`

It supports Apple's `fm serve`, any OpenAI-compatible `/v1/chat/completions` server, and Ollama's `/api/chat`.

The builder never asks for an API key. Enter the name of an environment variable and the generated code reads it at run time.

## Limits

- `fm serve` was tested on macOS 27.0 in December 2026. It ignored `max_tokens`, `seed` and `stop`, and refused `json_object`, so those options are hidden for the Apple model. `max_completion_tokens` works.
- The model has a limited context. Long chats end with an error, and you need to start a new one.
- The Private Cloud Compute model (`pcc`) appears only if your Mac offers it to `fm serve`. It has not been tested here.
- Text only. No images, tools or guided JSON output.
- The curl command is not quoted for PowerShell, cmd or fish. It uses `--fail-with-body`, which needs curl 7.76 or later.

## Develop

```sh
npm test        # needs Node 20 or later, curl, bash and python3
npm start       # http://localhost:8000
```

The tests run the generated code against a small local server that imitates both reply formats, and compare the received request with the intended one. They do not run against a real model server.

Not affiliated with OpenAI, Ollama or any server project.

## License

MIT

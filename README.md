# fmcli

A command builder for local language model servers.

**Use it: https://fmcli.github.io**

Enter a server address, model, prompt, system text and options. Get the same request as:

- `curl`, quoted for sh, bash and zsh
- Python, using only the standard library
- JavaScript, using `fetch`

It supports the OpenAI-compatible `/v1/chat/completions` endpoint and Ollama's `/api/chat`, with or without streaming.

## Keys

The page never asks for an API key. Enter the name of an environment variable and the generated code reads it at run time. Nothing you type is saved or sent.

## Limits

- The page does not contact your server, so it cannot check that a model exists or that an option is supported.
- The curl command is not quoted for PowerShell, cmd or fish. It uses `--fail-with-body`, which needs curl 7.76 or later.
- Very long prompts can exceed the system limit for one shell argument. The page warns you and suggests Python or JavaScript.
- Text and chat only. No images, tools or embeddings.

## Develop

```sh
npm test        # needs Node 20 or later, curl, bash and python3
npm start       # http://localhost:8000
```

The tests run the generated code against a small local server that imitates both reply formats, and compare the received request with the intended one. They do not run against a real model server.

Not affiliated with OpenAI, Ollama or any server project.

## License

MIT

ENV_PATH := /opt/homebrew/opt/llvm@22/bin:/opt/homebrew/opt/lld@22/bin:$(HOME)/.blood/bin:/opt/homebrew/bin:$(PATH)
BLOOD := PATH="$(ENV_PATH)" CC=/opt/homebrew/opt/llvm@22/bin/clang blood

.PHONY: all check test wasm server serve

all: check test wasm server

check:
	$(BLOOD) check

test:
	$(BLOOD) test

wasm:
	$(BLOOD) build beatblood_wasm --target wasm32-unknown-unknown --emit cdylib --opt=3 -o web/beatblood.wasm

server:
	mkdir -p dist
	$(BLOOD) build beatblood_server.main --opt=3 -o dist/beatblood-server

serve: wasm server
	PORT=$${PORT:-8787} WEB_DIR=web ./dist/beatblood-server

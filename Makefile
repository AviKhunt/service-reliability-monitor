# Every command names the cluster, so nothing here can touch another one by accident.
KUBECTL := kubectl --context kind-srm --namespace srm
PROMETHEUS := prom/prometheus:v3.17.0

.DEFAULT_GOAL := help
.PHONY: help install test rules run up down cluster-up deploy balance drills cluster-down

help: ## Show this list
	@awk -F ':.*## ' '/^[a-z-]+:.*## / {printf "  make %-14s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

install: ## Create .venv with the locked dependencies
	python3 -m venv .venv
	.venv/bin/pip install --quiet uv
	.venv/bin/uv sync --python .venv/bin/python --frozen --inexact --extra dev

test: rules ## Run the linter, the tests and the alert rule tests
	.venv/bin/ruff check .
	.venv/bin/ruff format --check .
	.venv/bin/pytest -q
	node --test tests/js/*.test.js

rules: ## Test the alert rules with Prometheus' own tool
	docker run --rm --entrypoint promtool -v "$(CURDIR)/monitoring/prometheus:/rules:ro" \
		$(PROMETHEUS) test rules /rules/alerts.test.yml

run: ## Run one monitor without Docker, on http://localhost:8080
	PORT=8080 .venv/bin/python -m srm

up: ## Start everything with Docker Compose
	docker compose up --build --detach --wait

down: ## Stop Docker Compose and delete its data
	docker compose down --volumes

cluster-up: ## Create the local Kubernetes cluster and deploy to it
	kind get clusters 2>/dev/null | grep -qx srm || kind create cluster --config k8s/kind.yaml --wait 120s
	$(MAKE) deploy

deploy: ## Build the image and roll it out to the cluster
	docker build --quiet --tag srm:local .
	kind load docker-image srm:local --name srm
	kubectl --context kind-srm apply --kustomize k8s
	$(KUBECTL) rollout restart deployment/srm deployment/orders-api deployment/inventory-api
	$(KUBECTL) rollout status deployment --timeout=180s

balance: ## Send 300 requests and count which replica answered
	.venv/bin/python -m drills balance

drills: ## Break the cluster in eight ways and record the recovery times
	.venv/bin/python -m drills

cluster-down: ## Delete the local cluster
	kind delete cluster --name srm

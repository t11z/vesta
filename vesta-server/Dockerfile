# vesta-server image. Build from the repo root:
#   docker build -f vesta-server/Dockerfile -t vesta-server .
# (compose.yaml does this for you.)

# Stage 1: compile the dashboard SPA (vesta-web/) to static files. Nothing
# from this stage ends up in the final image except its dist/ output -- the
# runtime never needs Node. The output is architecture-independent, so the stage
# runs on the build host's platform: a multi-arch build then never runs Node under
# emulation, where it crashes with an illegal instruction.
FROM --platform=$BUILDPLATFORM node:26-slim AS web-build
WORKDIR /repo
COPY vesta-web/package.json vesta-web/package-lock.json ./vesta-web/
RUN npm --prefix vesta-web ci
COPY vesta-web/ ./vesta-web/
# vite.config.ts's outDir (../vesta-server/vesta_server/webui/dist, relative
# to vesta-web/) lands this at /repo/vesta-server/vesta_server/webui/dist.
RUN npm --prefix vesta-web run build

FROM python:3.15-slim

WORKDIR /app
COPY vesta-server/ /app/
# The compiled SPA. Placed after the bulk COPY above so it wins
# over anything already at this path (there shouldn't be one -- dist/ is
# gitignored and .dockerignore keeps a stray local build out of the context
# -- but this ordering makes that guarantee independent of either).
COPY --from=web-build /repo/vesta-server/vesta_server/webui/dist /app/vesta_server/webui/dist
# Ship the shared deny-rule catalog so the best-effort policy mirror can load it
# (the resolver's container candidate is /app/docs/policy/deny_rules.json).
COPY docs/policy/ /app/docs/policy/

# Install the server. A runtime optional extra added to pyproject.toml must be
# named here as `".[extra]"`: the image is the deployment shape and an operator
# has no pip step to add it at. tests/test_packaging.py fails the build if the
# two drift apart.
RUN pip install --no-cache-dir . && mkdir -p /data

# The release workflow passes the git tag here so the running server reports its
# real version (see vesta_server/__init__.py); unset for local/dev builds.
ARG VESTA_SERVER_VERSION=""

# Bind to all interfaces inside the container; persist the SQLite store on a volume.
ENV VESTA_HOST=0.0.0.0 \
    VESTA_PORT=8000 \
    VESTA_DB_PATH=/data/vesta.sqlite \
    VESTA_SERVER_VERSION=${VESTA_SERVER_VERSION}

EXPOSE 8000
VOLUME ["/data"]

CMD ["vesta-server"]

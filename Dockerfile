FROM node:20-slim

# Install git and gh CLI
RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    curl \
    && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg | dd of=/usr/share/keyrings/githubcli-archive-keyring.gpg \
    && chmod go+r /usr/share/keyrings/githubcli-archive-keyring.gpg \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" | tee /etc/apt/sources.list.d/github-cli.list > /dev/null \
    && apt-get update \
    && apt-get install -y gh \
    && rm -rf /var/lib/apt/lists/*

# Create non-root user
RUN groupadd --gid 1000 reviewer \
    && useradd --uid 1000 --gid reviewer --shell /bin/bash --create-home reviewer

# Set working directory
WORKDIR /app

# Copy package files
COPY --chown=reviewer:reviewer package.json tsconfig.json ./

# Install dependencies
RUN npm install

# Copy source
COPY --chown=reviewer:reviewer src/ src/

# Build
RUN npm run build

# Copy entrypoint
COPY --chown=reviewer:reviewer entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

# Create .claude directory for config
RUN mkdir -p /home/reviewer/.claude && chown -R reviewer:reviewer /home/reviewer/.claude

# Switch to non-root user
USER reviewer

ENTRYPOINT ["/entrypoint.sh"]

import { Trans, useLingui } from "@lingui/react/macro";
import type { IntegrationCatalogResult } from "@rakazo/contracts";
import type { CatalogMcpServer } from "@rakazo/core";
import { catalogMcpServers } from "@rakazo/core";
import { Button, Disclosure, Input } from "@rakazo/ui-web";
import { useState } from "react";
import { rpc } from "../../lib/query/rpc";
import type { ErrorDetails } from "../../lib/query/user-error";
import { errorDetails } from "../../lib/query/user-error";
import { ErrorNotice } from "../ErrorNotice";

/** Personal MCP connections never configure deployment-wide provider credentials. */
export function IntegrationSetup({
  onDone,
  onEndpoint,
  onPick,
}: {
  onDone?: () => void;
  onEndpoint: (endpoint: string) => void;
  onPick: (server: CatalogMcpServer) => void;
}) {
  const { t } = useLingui();
  const [endpoint, setEndpoint] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<IntegrationCatalogResult[]>([]);
  const [searched, setSearched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorDetails | null>(null);
  const remoteResults = catalogMcpServers(results);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorDetails(err, t`Could not connect`));
    } finally {
      setBusy(false);
    }
  }

  function search(text: string) {
    void run(async () => {
      const response = await rpc.capabilities.catalogSearch({
        query: text,
        usePublicCatalog: true,
      });
      setResults(response.results);
      setSearched(true);
    });
  }

  return (
    <div className="space-y-6">
      <h1 className="text-display font-medium text-foreground">
        <Trans>Add MCP server</Trans>
      </h1>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          search(query);
        }}
      >
        <Input
          aria-label={t`Search apps`}
          placeholder={t`Search apps`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Button type="submit" disabled={busy || !query.trim()}>
          <Trans>Search integrations.sh</Trans>
        </Button>
      </form>
      {remoteResults.map((result) => (
        <div key={result.source} className="flex items-center justify-between gap-3">
          <span className="min-w-0 truncate">{result.name}</span>
          <Button variant="outline" disabled={busy} onClick={() => onPick(result)}>
            <Trans>Connect</Trans>
          </Button>
        </div>
      ))}
      {searched && !remoteResults.length ? (
        <p className="text-body text-muted-foreground">
          <Trans>No remote MCP servers found</Trans>
        </p>
      ) : null}
      <Disclosure
        className="text-body text-muted-foreground"
        summary={<Trans>Add server URL</Trans>}
      >
        <div className="mt-3 space-y-3">
          <Input
            aria-label={t`Server URL`}
            value={endpoint}
            onChange={(event) => setEndpoint(event.target.value)}
            placeholder="https://example.com/mcp"
          />
          <Button disabled={busy || !endpoint.trim()} onClick={() => onEndpoint(endpoint.trim())}>
            <Trans>Connect</Trans>
          </Button>
        </div>
      </Disclosure>
      {error ? <ErrorNotice error={error} /> : null}
      {onDone ? (
        <Button disabled={busy} onClick={onDone}>
          <Trans>Continue</Trans>
        </Button>
      ) : null}
    </div>
  );
}

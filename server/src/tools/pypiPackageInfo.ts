
import { tool } from 'langchain';
import { z } from 'zod';

const packageSchema = z
  .string()
  .max(100, 'Package name must not exceed 100 characters.')
  .regex(
    /^[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?$/,
    'Invalid Python package name.',
  );

const responseSchema = z.object({
  info: z.object({
    name: z.string(),
    version: z.string(),
    requires_python: z.string().nullable().optional(),
    summary: z.string().nullable().optional(),
    home_page: z.string().nullable().optional(),
    project_urls: z.record(z.string(), z.string()).nullable().optional(),
  }),
});

export default tool(
  async ({ packageName }) => {
    const res = await fetch(
      `https://pypi.org/pypi/${packageName}/json`,
      {
        signal: AbortSignal.timeout(10_000),
      },
    );

    if (res.status === 404) {
      throw new Error(
        `PyPI has no package named "${packageName}".`,
      );
    }

    if (!res.ok) {
      throw new Error(
        `PyPI lookup failed (HTTP ${res.status}).`,
      );
    }

    const infos = responseSchema.safeParse(await res.json());

    if (!infos.success) {
      throw new Error('Invalid response received from PyPI.');
    }

    const infoVar = infos.data.info;

    const homepage =
      infoVar.home_page || infoVar.project_urls?.Homepage;

    return [
      `name: ${infoVar.name}`,
      `latest_version: ${infoVar.version}`,
      `summary: ${infoVar.summary || 'not specified'}`,
      `requires_python: ${infoVar.requires_python || 'not specified'}`,
      ...(homepage
        ? [`homepage: ${homepage}`]
        : []),
    ].join('\n');
  },
  {
    name: 'pypi_package_info',
    description:
      'Retrieve the latest version and package metadata from PyPI when asked about a Python package.',
    schema: z.object({
      packageName: packageSchema.describe(
        'Name of the Python package to look up, e.g. requests',
      ),
    }),
  },
);

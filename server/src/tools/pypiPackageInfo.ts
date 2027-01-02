
import { tool } from 'langchain';
import { z } from 'zod';

const packageNameFormat = /^[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?$/;

const packageName = z
  .string()
  .trim()
  .regex(packageNameFormat, 'Invalid Package Name')
  .min(1)
  .max(100, {
    message: 'Package name cannot be greater than 100 characters',
  })
  .describe('The Python package name to look up, e.g. requests');

const pypiResponse = z.object({
  info: z.object({
    name: z.string(),
    version: z.string(),
    summary: z.string().nullable(),
    requires_python: z.string().nullable(),
    home_page: z.string().nullable(),
    project_urls: z.record(z.string(), z.string()).nullable(),
  }),
});

export default tool(
  async ({ packageName }) => {
    const response = await fetch(
      `https://pypi.org/pypi/${encodeURIComponent(packageName)}/json`,
      {
        signal: AbortSignal.timeout(10_000),
      },
    );

    if (response.status === 404) {
      throw new Error(`PyPI has no package named "${packageName}".`);
    }

    if (!response.ok) {
      throw new Error(
        `PyPI request failed with status ${response.status}.`,
      );
    }

    const rawData: unknown = await response.json();
    const data = pypiResponse.parse(rawData);

    const info = data.info;

    const summary = info.summary || 'not specified';

    const requiresPython = info.requires_python || 'not specified';

    const homePage =
      info.home_page ||
      info.project_urls?.Homepage ||
      info.project_urls?.Home;

    return [
      `Name: ${info.name}`,
      `Latest version: ${info.version}`,
      `Summary: ${summary}`,
      `Requires Python: ${requiresPython}`,
      ...(homePage ? [`Home page: ${homePage}`] : []),
    ].join('\n');
  },
  {
    name: 'pypi_package_info',
    description:
      'Use this tool to retrieve the latest Python package information from PyPI.',
    schema: z.object({ packageName }),
  },
);

import { z } from 'zod';
import { collectPages, serializeResult, startBackgroundCommand } from './operations.js';
import { safeErrorMessage } from './security.js';

const stringRecord = z.record(z.string(), z.string());
const idSchema = z.string().min(1);

function jsonText(value: unknown): string {
  return JSON.stringify(serializeResult(value), null, 2);
}

export function registerE2BTools(server: any, e2b: any): void {
  const { Sandbox, Template, Volume, Secret } = e2b;

  const register = (name: string, description: string, inputSchema: any, handler: (args: any) => Promise<unknown>) => {
    server.registerTool(name, { description, inputSchema }, async (args: any) => {
      try {
        const result = await handler(args);
        return { content: [{ type: 'text', text: jsonText(result) }] };
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: safeErrorMessage(error) }] };
      }
    });
  };

  register('e2b_account_status', 'Check E2B API connectivity and summarize accessible sandbox, template, volume and secret resource surfaces.', {}, async () => {
    const checks = await Promise.allSettled([
      Sandbox.list({ limit: 1 }).nextItems(),
      Template.list().nextItems(),
      Volume.list(),
      Secret.list().nextItems(),
    ]);
    const names = ['sandboxes', 'templates', 'volumes', 'secrets'];
    return {
      connected: checks.some((item) => item.status === 'fulfilled'),
      resources: Object.fromEntries(checks.map((item, index) => [
        names[index], item.status === 'fulfilled'
          ? { accessible: true, sampleCount: Array.isArray(item.value) ? item.value.length : 0 }
          : { accessible: false, error: safeErrorMessage(item.reason) },
      ])),
    };
  });

  register('e2b_sandbox_create', 'Create a new E2B sandbox. Supports templates, environment variables, metadata, timeout, lifecycle and volume mounts.', {
    template: z.string().optional(),
    timeoutMs: z.number().int().positive().optional(),
    metadata: stringRecord.optional(),
    envs: stringRecord.optional(),
    volumeMounts: stringRecord.optional(),
    lifecycle: z.object({ onTimeout: z.enum(['pause', 'kill']).optional(), autoResume: z.boolean().optional() }).optional(),
  }, async (args) => {
    const options = Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined));
    const sandbox = await Sandbox.create(options);
    return { sandboxId: sandbox.sandboxId, info: await sandbox.getInfo() };
  });

  register('e2b_sandbox_list', 'List E2B sandboxes with optional running/paused filter and pagination.', {
    state: z.enum(['running', 'paused']).optional(),
    limit: z.number().int().min(1).max(100).optional(),
    maxPages: z.number().int().min(1).max(10).optional(),
    order: z.enum(['asc', 'desc']).optional(),
  }, async ({ state, limit, maxPages, order }) => {
    const paginator = Sandbox.list({
      limit: limit ?? 20,
      order,
      query: state ? { state: [state] } : undefined,
    });
    return collectPages(paginator, maxPages ?? 5);
  });

  register('e2b_sandbox_info', 'Get metadata and status for a sandbox by ID. Connecting to a paused sandbox may resume it according to E2B behavior.', {
    sandboxId: idSchema,
  }, async ({ sandboxId }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    return { sandboxId, info: await sandbox.getInfo(), running: await sandbox.isRunning() };
  });

  register('e2b_sandbox_pause', 'Pause a sandbox and preserve its state according to the selected snapshot mode.', {
    sandboxId: idSchema,
    mode: z.enum(['full', 'filesystem']).optional(),
    strict: z.boolean().optional(),
  }, async ({ sandboxId, mode, strict }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    return { sandboxId, paused: await sandbox.pause({ mode, strict }) };
  });

  register('e2b_sandbox_resume', 'Resume or reconnect to an existing E2B sandbox.', {
    sandboxId: idSchema,
    onResume: z.enum(['restore', 'reboot']).optional(),
  }, async ({ sandboxId, onResume }) => {
    const sandbox = await Sandbox.connect(sandboxId, { onResume });
    return { sandboxId: sandbox.sandboxId, info: await sandbox.getInfo() };
  });

  register('e2b_sandbox_kill', 'Permanently stop and delete a sandbox. This operation is destructive.', {
    sandboxId: idSchema,
  }, async ({ sandboxId }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    return { sandboxId, killed: await sandbox.kill() };
  });

  register('e2b_sandbox_set_timeout', 'Change the maximum lifetime of a running sandbox in milliseconds.', {
    sandboxId: idSchema,
    timeoutMs: z.number().int().positive(),
  }, async ({ sandboxId, timeoutMs }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    await sandbox.setTimeout(timeoutMs);
    return { sandboxId, timeoutMs, updated: true };
  });

  register('e2b_sandbox_metrics', 'Retrieve CPU, memory and disk metrics for a sandbox where supported by its template and plan.', {
    sandboxId: idSchema,
  }, async ({ sandboxId }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    return sandbox.getMetrics();
  });

  register('e2b_sandbox_set_paused_retention', 'Set how long a paused sandbox is retained before E2B deletes it. Pass null to remove the retention limit.', {
    sandboxId: idSchema,
    retentionMs: z.number().int().positive().nullable(),
  }, async ({ sandboxId, retentionMs }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    await sandbox.setPausedRetention(retentionMs);
    return { sandboxId, retentionMs, updated: true };
  });

  register('e2b_sandbox_update_network', 'Replace a sandbox network policy using the E2B SDK network update structure.', {
    sandboxId: idSchema,
    network: z.record(z.string(), z.unknown()),
  }, async ({ sandboxId, network }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    await sandbox.updateNetwork(network);
    return { sandboxId, updated: true };
  });

  register('e2b_sandbox_port_host', 'Get the public hostname for a port exposed by a sandbox.', {
    sandboxId: idSchema,
    port: z.number().int().min(1024).max(65535),
  }, async ({ sandboxId, port }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    return { sandboxId, port, host: sandbox.getHost(port) };
  });

  register('e2b_sandbox_fork', 'Fork a running sandbox from a snapshot of its current state.', {
    sandboxId: idSchema,
    count: z.number().int().min(1).max(10).optional(),
    timeoutMs: z.number().int().positive().optional(),
  }, async ({ sandboxId, count, timeoutMs }) => {
    const results = await Sandbox.fork(sandboxId, { count: count ?? 1, timeoutMs });
    return results.map((item: any) => item instanceof Error
      ? { error: safeErrorMessage(item) }
      : { sandboxId: item.sandboxId });
  });

  register('e2b_command_run', 'Run a shell command synchronously inside a sandbox and return stdout, stderr and exit code.', {
    sandboxId: idSchema,
    command: z.string().min(1),
    cwd: z.string().optional(),
    envs: stringRecord.optional(),
    timeoutMs: z.number().int().positive().optional(),
  }, async ({ sandboxId, command, cwd, envs, timeoutMs }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    const result = await sandbox.commands.run(command, { cwd, envs, timeoutMs });
    return { sandboxId, command, ...result };
  });

  register('e2b_command_start', 'Start a long-running shell command in the background. Returns a process ID for later inspection, waiting or termination.', {
    sandboxId: idSchema,
    command: z.string().min(1),
    cwd: z.string().optional(),
    envs: stringRecord.optional(),
    timeoutMs: z.number().int().positive().optional(),
    stdin: z.boolean().optional(),
  }, async ({ sandboxId, command, cwd, envs, timeoutMs, stdin }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    return { sandboxId, command, ...await startBackgroundCommand(sandbox, command, { cwd, envs, timeoutMs, stdin }) };
  });

  register('e2b_process_list', 'List active commands and pseudo-terminal processes inside a sandbox.', {
    sandboxId: idSchema,
  }, async ({ sandboxId }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    return sandbox.commands.list();
  });

  register('e2b_process_wait', 'Reconnect to a running command by PID and wait for its result, returning captured output.', {
    sandboxId: idSchema,
    processId: z.number().int().positive(),
    timeoutMs: z.number().int().positive().optional(),
  }, async ({ sandboxId, processId, timeoutMs }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    const handle = await sandbox.commands.connect(processId, { timeoutMs: timeoutMs ?? 60_000 });
    return { processId, ...(await handle.wait()) };
  });

  register('e2b_process_kill', 'Force-kill a running command process inside a sandbox.', {
    sandboxId: idSchema,
    processId: z.number().int().positive(),
  }, async ({ sandboxId, processId }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    return { processId, killed: await sandbox.commands.kill(processId) };
  });

  register('e2b_process_send_stdin', 'Send text or input bytes to a process started with stdin enabled.', {
    sandboxId: idSchema,
    processId: z.number().int().positive(),
    data: z.string(),
    closeStdin: z.boolean().optional(),
  }, async ({ sandboxId, processId, data, closeStdin }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    await sandbox.commands.sendStdin(processId, data);
    if (closeStdin) await sandbox.commands.closeStdin(processId);
    return { processId, sent: true, closed: Boolean(closeStdin) };
  });

  register('e2b_file_list', 'List files and directories inside a sandbox.', {
    sandboxId: idSchema,
    path: z.string().default('/'),
  }, async ({ sandboxId, path }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    return sandbox.files.list(path);
  });

  register('e2b_file_read', 'Read a file from a sandbox as UTF-8 text or base64.', {
    sandboxId: idSchema,
    path: z.string().min(1),
    encoding: z.enum(['text', 'base64']).optional(),
  }, async ({ sandboxId, path, encoding }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    const content = await sandbox.files.read(path);
    return encoding === 'base64'
      ? { path, encoding, contentBase64: Buffer.from(content).toString('base64') }
      : { path, encoding: 'text', content };
  });

  register('e2b_file_write', 'Write UTF-8 text or base64-encoded bytes to a sandbox file.', {
    sandboxId: idSchema,
    path: z.string().min(1),
    contentText: z.string().optional(),
    contentBase64: z.string().optional(),
  }, async ({ sandboxId, path, contentText, contentBase64 }) => {
    if (contentText === undefined && contentBase64 === undefined) throw new Error('Provide contentText or contentBase64.');
    const sandbox = await Sandbox.connect(sandboxId);
    const content = contentBase64 !== undefined ? Buffer.from(contentBase64, 'base64') : contentText!;
    await sandbox.files.write(path, content);
    return { path, written: true, bytes: Buffer.byteLength(content) };
  });

  register('e2b_file_stat', 'Get metadata for a file or directory inside a sandbox.', {
    sandboxId: idSchema,
    path: z.string().min(1),
  }, async ({ sandboxId, path }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    return sandbox.files.stat(path);
  });

  register('e2b_file_exists', 'Check whether a file or directory exists in a sandbox.', {
    sandboxId: idSchema,
    path: z.string().min(1),
  }, async ({ sandboxId, path }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    return { path, exists: await sandbox.files.exists(path) };
  });

  register('e2b_file_mkdir', 'Create a directory inside a sandbox.', {
    sandboxId: idSchema,
    path: z.string().min(1),
  }, async ({ sandboxId, path }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    return sandbox.files.makeDir(path);
  });

  register('e2b_file_rename', 'Move or rename a file or directory inside a sandbox.', {
    sandboxId: idSchema,
    oldPath: z.string().min(1),
    newPath: z.string().min(1),
  }, async ({ sandboxId, oldPath, newPath }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    return sandbox.files.rename(oldPath, newPath);
  });

  register('e2b_file_remove', 'Permanently remove a file or directory from a sandbox.', {
    sandboxId: idSchema,
    path: z.string().min(1),
  }, async ({ sandboxId, path }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    await sandbox.files.remove(path);
    return { path, removed: true };
  });

  register('e2b_file_upload_url', 'Create a URL that can be used to upload a file directly to a sandbox.', {
    sandboxId: idSchema,
    path: z.string().optional(),
    signatureExpirationSeconds: z.number().int().positive().optional(),
  }, async ({ sandboxId, path, signatureExpirationSeconds }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    return { path, uploadUrl: await sandbox.uploadUrl(path, { useSignatureExpiration: signatureExpirationSeconds }) };
  });

  register('e2b_file_download_url', 'Create a URL that can be used to download a file directly from a sandbox.', {
    sandboxId: idSchema,
    path: z.string().min(1),
    signatureExpirationSeconds: z.number().int().positive().optional(),
  }, async ({ sandboxId, path, signatureExpirationSeconds }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    return { path, downloadUrl: await sandbox.downloadUrl(path, { useSignatureExpiration: signatureExpirationSeconds }) };
  });

  register('e2b_snapshot_create', 'Create a persistent snapshot of a sandbox. The sandbox is paused while the snapshot is created.', {
    sandboxId: idSchema,
    name: z.string().optional(),
    mode: z.enum(['full', 'filesystem']).optional(),
  }, async ({ sandboxId, name, mode }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    return sandbox.createSnapshot({ name, mode });
  });

  register('e2b_snapshot_list', 'List snapshots associated with a sandbox.', {
    sandboxId: idSchema,
    limit: z.number().int().min(1).max(100).optional(),
    maxPages: z.number().int().min(1).max(10).optional(),
  }, async ({ sandboxId, limit, maxPages }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    return collectPages(sandbox.listSnapshots({ limit: limit ?? 20 }), maxPages ?? 5);
  });

  register('e2b_snapshot_delete', 'Permanently delete an E2B snapshot by its snapshot ID.', {
    snapshotId: idSchema,
  }, async ({ snapshotId }) => ({ snapshotId, deleted: await Sandbox.deleteSnapshot(snapshotId) }));

  register('e2b_pty_create', 'Create an interactive pseudo-terminal session inside a sandbox.', {
    sandboxId: idSchema,
    cols: z.number().int().positive().optional(),
    rows: z.number().int().positive().optional(),
  }, async ({ sandboxId, cols, rows }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    const pty = await sandbox.pty.create({ cols: cols ?? 120, rows: rows ?? 30 });
    return { sandboxId, processId: pty.pid, created: true };
  });

  register('e2b_pty_send_input', 'Send text input to an interactive pseudo-terminal process.', {
    sandboxId: idSchema,
    processId: z.number().int().positive(),
    data: z.string(),
  }, async ({ sandboxId, processId, data }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    await sandbox.pty.sendInput(processId, new TextEncoder().encode(data));
    return { processId, sent: true };
  });

  register('e2b_pty_resize', 'Resize an interactive pseudo-terminal session.', {
    sandboxId: idSchema,
    processId: z.number().int().positive(),
    cols: z.number().int().positive(),
    rows: z.number().int().positive(),
  }, async ({ sandboxId, processId, cols, rows }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    await sandbox.pty.resize(processId, { cols, rows });
    return { processId, cols, rows, resized: true };
  });

  register('e2b_pty_kill', 'Terminate an interactive pseudo-terminal process.', {
    sandboxId: idSchema,
    processId: z.number().int().positive(),
  }, async ({ sandboxId, processId }) => {
    const sandbox = await Sandbox.connect(sandboxId);
    return { processId, killed: await sandbox.pty.kill(processId) };
  });

  register('e2b_volume_create', 'Create a persistent E2B volume.', {
    name: z.string().optional(),
  }, async ({ name }) => {
    const volume = await Volume.create(name);
    return { volumeId: volume.volumeId, name: volume.name };
  });

  register('e2b_volume_list', 'List persistent E2B volumes.', {}, async () => Volume.list());

  register('e2b_volume_info', 'Get metadata for a persistent E2B volume.', {
    volumeId: idSchema,
  }, async ({ volumeId }) => Volume.getInfo(volumeId));

  register('e2b_volume_delete', 'Permanently delete a persistent E2B volume. The volume must not be mounted by active sandboxes.', {
    volumeId: idSchema,
  }, async ({ volumeId }) => ({ volumeId, deleted: await Volume.destroy(volumeId) }));

  register('e2b_volume_file_list', 'List files and directories inside a persistent volume.', {
    volumeId: idSchema,
    path: z.string().default('/'),
    depth: z.number().int().positive().optional(),
  }, async ({ volumeId, path, depth }) => {
    const volume = await Volume.connect(volumeId);
    return volume.list(path, { depth });
  });

  register('e2b_volume_file_read', 'Read a file from a persistent volume.', {
    volumeId: idSchema,
    path: z.string().min(1),
    encoding: z.enum(['text', 'base64']).optional(),
  }, async ({ volumeId, path, encoding }) => {
    const volume = await Volume.connect(volumeId);
    const data = await volume.readFile(path, encoding === 'base64' ? { format: 'bytes' } : undefined);
    return encoding === 'base64'
      ? { path, encoding, contentBase64: Buffer.from(data).toString('base64') }
      : { path, encoding: 'text', content: data };
  });

  register('e2b_volume_file_write', 'Write text or base64-encoded bytes to a persistent volume.', {
    volumeId: idSchema,
    path: z.string().min(1),
    contentText: z.string().optional(),
    contentBase64: z.string().optional(),
  }, async ({ volumeId, path, contentText, contentBase64 }) => {
    if (contentText === undefined && contentBase64 === undefined) throw new Error('Provide contentText or contentBase64.');
    const volume = await Volume.connect(volumeId);
    const data = contentBase64 !== undefined ? Buffer.from(contentBase64, 'base64') : contentText!;
    await volume.writeFile(path, data);
    return { path, written: true, bytes: Buffer.byteLength(data) };
  });

  register('e2b_volume_file_remove', 'Permanently remove a file or directory from a persistent volume.', {
    volumeId: idSchema,
    path: z.string().min(1),
  }, async ({ volumeId, path }) => {
    const volume = await Volume.connect(volumeId);
    await volume.remove(path);
    return { path, removed: true };
  });

  register('e2b_template_list', 'List E2B templates and their available metadata.', {}, async () => {
    const paginator = Template.list();
    return collectPages(paginator, 10);
  });

  register('e2b_template_exists', 'Check whether an E2B template exists.', {
    nameOrId: idSchema,
  }, async ({ nameOrId }) => ({ nameOrId, exists: await Template.exists(nameOrId) }));

  register('e2b_template_delete', 'Permanently delete an E2B template or snapshot.', {
    nameOrId: idSchema,
  }, async ({ nameOrId }) => ({ nameOrId, deleted: await Template.delete(nameOrId) }));

  register('e2b_template_build', 'Build a reusable E2B template from a Python, Node.js or base image with optional build commands and start command.', {
    name: idSchema,
    image: z.enum(['python', 'node', 'base']),
    imageVersion: z.string().optional(),
    runCommands: z.array(z.string()).optional(),
    workdir: z.string().optional(),
    envs: stringRecord.optional(),
    startCommand: z.string().optional(),
    tags: z.array(z.string()).optional(),
    cpuCount: z.number().int().positive().optional(),
    memoryMB: z.number().int().positive().optional(),
    skipCache: z.boolean().optional(),
  }, async ({ name, image, imageVersion, runCommands, workdir, envs, startCommand, tags, cpuCount, memoryMB, skipCache }) => {
    let builder = Template();
    if (image === 'python') builder = builder.fromPythonImage(imageVersion ?? '3.12');
    else if (image === 'node') builder = builder.fromNodeImage(imageVersion ?? '22');
    else builder = builder.fromBaseImage();
    for (const command of runCommands ?? []) builder = builder.runCmd(command);
    if (workdir) builder = builder.setWorkdir(workdir);
    if (envs) builder = builder.setEnvs(envs);
    if (startCommand) builder = builder.setStartCmd(startCommand);
    return Template.build(builder, name, { tags, cpuCount, memoryMB, skipCache });
  });

  register('e2b_template_build_status', 'Check the status and recent build logs for an E2B template build.', {
    templateId: idSchema,
    buildId: idSchema,
    logsOffset: z.number().int().min(0).optional(),
  }, async ({ templateId, buildId, logsOffset }) => Template.getBuildStatus(templateId, { buildID: buildId, logsOffset: logsOffset ?? 0 }));

  register('e2b_template_list_builds', 'List build records for an E2B template.', {
    nameOrId: idSchema,
    tags: z.array(z.string()).optional(),
  }, async ({ nameOrId, tags }) => collectPages(Template.listBuilds(nameOrId, { tags }), 10));

  register('e2b_template_assign_tags', 'Assign tags to an E2B template.', {
    templateId: idSchema,
    tags: z.array(z.string()).min(1),
  }, async ({ templateId, tags }) => {
    await Template.assignTags(templateId, tags);
    return { templateId, tags, updated: true };
  });

  register('e2b_template_get_tags', 'Get the tags assigned to an E2B template.', {
    templateId: idSchema,
  }, async ({ templateId }) => Template.getTags(templateId));

  register('e2b_template_remove_tags', 'Remove tags from an E2B template.', {
    templateId: idSchema,
    tags: z.array(z.string()).min(1),
  }, async ({ templateId, tags }) => {
    await Template.removeTags(templateId, tags);
    return { templateId, tags, removed: true };
  });

  register('e2b_secret_create', 'Create an E2B managed secret. The value is write-only in E2B and will not be returned by this tool.', {
    name: idSchema,
    value: z.string(),
  }, async ({ name, value }) => {
    await Secret.create(name, value);
    return { name, created: true };
  });

  register('e2b_secret_update', 'Update an E2B managed secret. The value is write-only in E2B and will not be returned by this tool.', {
    name: idSchema,
    value: z.string(),
  }, async ({ name, value }) => {
    await Secret.update(name, value);
    return { name, updated: true };
  });

  register('e2b_secret_list', 'List E2B managed secrets and metadata. Secret values are never returned.', {}, async () => collectPages(Secret.list(), 10));

  register('e2b_secret_info', 'Get metadata for an E2B managed secret without revealing its value.', {
    name: idSchema,
  }, async ({ name }) => Secret.getInfo(name));

  register('e2b_secret_exists', 'Check whether an E2B managed secret exists.', {
    name: idSchema,
  }, async ({ name }) => ({ name, exists: await Secret.exists(name) }));

  register('e2b_secret_delete', 'Permanently delete an E2B managed secret.', {
    name: idSchema,
  }, async ({ name }) => ({ name, deleted: await Secret.destroy(name) }));
}

import { createRef } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ChatSidebar } from './ChatSidebar.tsx';
describe('ChatSidebar search', () => {
  const chats = [
    {
      id: 'chat-1',
      title: 'Trip to Kyoto',
      updatedAt: new Date(2026, 11, 21, 10, 0).toISOString(),
    },
    {
      id: 'chat-2',
      title: 'Team time zones',
      updatedAt: new Date(2026, 11, 21, 9, 0).toISOString(),
    },
  ];

  function renderSidebar() {
    return render(
      <MemoryRouter>
        <ChatSidebar drawerRef={createRef<HTMLElement>()}
          chats={chats}
          projects={[]}
          projectsLoading={false}
          open={false}
          collapsed={false}
          onNewChat={vi.fn()}
          onOpenSwitcher={vi.fn()}
          onRenameChat={vi.fn().mockResolvedValue(undefined)}
          onPinChat={vi.fn().mockResolvedValue(undefined)}
          onSignOut={vi.fn()}
          onClose={vi.fn()}
          onCollapse={vi.fn()}
          onCreateProject={vi.fn(async () => ({
            id: 'project-1',
            data: {
              title: 'Test project',
              instructions: '',
              userId: 'user-1',
              createdAt: '',
              updatedAt: '',
            },
          }))}
          onRenameProject={vi.fn(async () => undefined)}
          onUpdateProjectInstructions={vi.fn(async () => undefined)}
          onDeleteProject={vi.fn(async () => undefined)}
          onAssignChatToProject={vi.fn(async () => undefined)}
        />
      </MemoryRouter>,
    );
  }

  it('filters chat titles case-insensitively', async () => {
    const user = userEvent.setup();
    renderSidebar();

    await user.type(screen.getByRole('searchbox', { name: 'Search chats' }), 'KYOTO');

    expect(screen.getByRole('link', { name: 'Trip to Kyoto' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Team time zones' })).not.toBeInTheDocument();
  });

  it('restores all chats when the search is cleared', async () => {
    const user = userEvent.setup();
    renderSidebar();

    const search = screen.getByRole('searchbox', {
      name: 'Search chats',
    });

    await user.type(search, 'kyoto');

    expect(screen.queryByRole('link', { name: 'Team time zones' })).not.toBeInTheDocument();

    await user.clear(search);

    expect(screen.getByRole('link', { name: 'Trip to Kyoto' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Team time zones' })).toBeInTheDocument();
  });

  it('shows a no-results message when no chat title matches', async () => {
    const user = userEvent.setup();
    renderSidebar();

    await user.type(screen.getByRole('searchbox', { name: 'Search chats' }), 'recipes');

    expect(screen.getByText('No matching chats')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Trip to Kyoto' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Team time zones' })).not.toBeInTheDocument();
  });

  it('includes pinned chats in search results', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <ChatSidebar drawerRef={createRef<HTMLElement>()}
          chats={[
            {
              id: 'pinned-1',
              title: 'Pinned Kyoto trip',
              pinnedAt: new Date(2026, 11, 21, 10, 0).toISOString(),
            },
            { id: 'chat-2', title: 'Team time zones' },
          ]}
          projects={[]}
          projectsLoading={false}
          open={false}
          collapsed={false}
          onNewChat={vi.fn()}
          onOpenSwitcher={vi.fn()}
          onRenameChat={vi.fn().mockResolvedValue(undefined)}
          onPinChat={vi.fn().mockResolvedValue(undefined)}
          onSignOut={vi.fn()}
          onClose={vi.fn()}
          onCollapse={vi.fn()}
          onCreateProject={vi.fn().mockResolvedValue({})}
          onRenameProject={vi.fn().mockResolvedValue(undefined)}
          onUpdateProjectInstructions={vi.fn().mockResolvedValue(undefined)}
          onDeleteProject={vi.fn().mockResolvedValue(undefined)}
          onAssignChatToProject={vi.fn().mockResolvedValue(undefined)}
        />
      </MemoryRouter>,
    );

    await user.type(screen.getByRole('searchbox', { name: 'Search chats' }), 'kyoto');

    expect(screen.getByRole('link', { name: 'Pinned Kyoto trip' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Team time zones' })).not.toBeInTheDocument();
  });
});

describe('ChatSidebar date groups', () => {
  it('groups chats under date headings and keeps the active chat reachable by keyboard', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });

    try {
      vi.setSystemTime(new Date(2026, 11, 21, 12, 0));
      const user = userEvent.setup();

      render(
        <MemoryRouter>
          <ChatSidebar drawerRef={createRef<HTMLElement>()}
            chats={[
              {
                id: 'today',
                title: 'Today chat',
                updatedAt: new Date(2026, 11, 21, 9, 0).toISOString(),
              },
              {
                id: 'yesterday',
                title: 'Yesterday chat',
                updatedAt: new Date(2026, 11, 20, 9, 0).toISOString(),
              },
              {
                id: 'older',
                title: 'Older chat',
                updatedAt: new Date(2025, 10, 15, 9, 0).toISOString(),
              },
              { id: 'legacy', title: 'Legacy chat' },
            ]}
            projects={[]}
            projectsLoading={false}
            chatId="today"
            open={false}
            collapsed={false}
            onNewChat={vi.fn()}
            onOpenSwitcher={vi.fn()}
            onRenameChat={vi.fn().mockResolvedValue(undefined)}
            onPinChat={vi.fn().mockResolvedValue(undefined)}
            onSignOut={vi.fn()}
            onClose={vi.fn()}
            onCollapse={vi.fn()}
            onCreateProject={vi.fn().mockResolvedValue({})}
            onRenameProject={vi.fn().mockResolvedValue(undefined)}
            onUpdateProjectInstructions={vi.fn().mockResolvedValue(undefined)}
            onDeleteProject={vi.fn().mockResolvedValue(undefined)}
            onAssignChatToProject={vi.fn().mockResolvedValue(undefined)}
          />
        </MemoryRouter>,
      );

      expect(screen.getByRole('heading', { name: 'Today' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Yesterday' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'November 2025' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Unknown date' })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Previous 7 days' })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Legacy chat' })).toBeInTheDocument();

      const activeChat = screen.getByRole('link', { name: 'Today chat' });
      expect(activeChat).toHaveAttribute('aria-current', 'page');

      for (let index = 0; index < 10 && document.activeElement !== activeChat; index += 1) {
        await user.tab();
      }

      expect(activeChat).toHaveFocus();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ChatSidebar pinning', () => {
  it('displays pinned chats above date groups, most recently pinned first', () => {
    render(
      <MemoryRouter>
        <ChatSidebar drawerRef={createRef<HTMLElement>()}
          chats={[
            {
              id: 'chat-1',
              title: 'First pinned',
              pinnedAt: new Date(2026, 11, 20).toISOString(),
            },
            {
              id: 'chat-2',
              title: 'Recently pinned',
              pinnedAt: new Date(2026, 11, 21).toISOString(),
            },
            {
              id: 'chat-3',
              title: 'Regular chat',
              updatedAt: new Date(2026, 11, 21).toISOString(),
            },
          ]}
          projects={[]}
          projectsLoading={false}
          open={false}
          collapsed={false}
          onNewChat={vi.fn()}
          onOpenSwitcher={vi.fn()}
          onRenameChat={vi.fn().mockResolvedValue(undefined)}
          onPinChat={vi.fn().mockResolvedValue(undefined)}
          onSignOut={vi.fn()}
          onClose={vi.fn()}
          onCollapse={vi.fn()}
          onCreateProject={vi.fn().mockResolvedValue({})}
          onRenameProject={vi.fn().mockResolvedValue(undefined)}
          onUpdateProjectInstructions={vi.fn().mockResolvedValue(undefined)}
          onDeleteProject={vi.fn().mockResolvedValue(undefined)}
          onAssignChatToProject={vi.fn().mockResolvedValue(undefined)}
        />
      </MemoryRouter>,
    );

    const pinnedSection = screen.getByRole('heading', { name: 'Pinned' }).closest('section');

    expect(pinnedSection).not.toBeNull();

    const pinnedLinks = within(pinnedSection!).getAllByRole('link');

    expect(pinnedLinks.map((link) => link.textContent)).toEqual(['Recently pinned', 'First pinned']);

    const regularChat = screen.getByRole('link', { name: 'Regular chat' });

    expect(
      pinnedSection!.compareDocumentPosition(regularChat) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('pins an unpinned chat when the pin button is clicked', async () => {
    const user = userEvent.setup();
    const onPinChat = vi.fn().mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <ChatSidebar drawerRef={createRef<HTMLElement>()}
          chats={[{ id: 'chat-1', title: 'Trip to Kyoto' }]}
          projects={[]}
          projectsLoading={false}
          open={false}
          collapsed={false}
          onNewChat={vi.fn()}
          onOpenSwitcher={vi.fn()}
          onRenameChat={vi.fn().mockResolvedValue(undefined)}
          onPinChat={onPinChat}
          onSignOut={vi.fn()}
          onClose={vi.fn()}
          onCollapse={vi.fn()}
          onCreateProject={vi.fn().mockResolvedValue({})}
          onRenameProject={vi.fn().mockResolvedValue(undefined)}
          onUpdateProjectInstructions={vi.fn().mockResolvedValue(undefined)}
          onDeleteProject={vi.fn().mockResolvedValue(undefined)}
          onAssignChatToProject={vi.fn().mockResolvedValue(undefined)}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Pin Trip to Kyoto' }));

    expect(onPinChat).toHaveBeenCalledExactlyOnceWith('chat-1', true);
  });

  it('unpins an already pinned chat when the unpin button is clicked', async () => {
    const user = userEvent.setup();
    const onPinChat = vi.fn().mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <ChatSidebar drawerRef={createRef<HTMLElement>()}
          chats={[
            {
              id: 'chat-1',
              title: 'Trip to Kyoto',
              pinnedAt: new Date(2026, 11, 21).toISOString(),
            },
          ]}
          projects={[]}
          projectsLoading={false}
          open={false}
          collapsed={false}
          onNewChat={vi.fn()}
          onOpenSwitcher={vi.fn()}
          onRenameChat={vi.fn().mockResolvedValue(undefined)}
          onPinChat={onPinChat}
          onSignOut={vi.fn()}
          onClose={vi.fn()}
          onCollapse={vi.fn()}
          onCreateProject={vi.fn().mockResolvedValue({})}
          onRenameProject={vi.fn().mockResolvedValue(undefined)}
          onUpdateProjectInstructions={vi.fn().mockResolvedValue(undefined)}
          onDeleteProject={vi.fn().mockResolvedValue(undefined)}
          onAssignChatToProject={vi.fn().mockResolvedValue(undefined)}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Unpin Trip to Kyoto' }));

    expect(onPinChat).toHaveBeenCalledExactlyOnceWith('chat-1', false);
  });

  it('displays an error when pinning fails', async () => {
    const user = userEvent.setup();
    const onPinChat = vi.fn().mockRejectedValue(new Error('Pin operation failed'));

    render(
      <MemoryRouter>
        <ChatSidebar drawerRef={createRef<HTMLElement>()}
          chats={[{ id: 'chat-1', title: 'Trip to Kyoto' }]}
          projects={[]}
          projectsLoading={false}
          open={false}
          collapsed={false}
         
          onNewChat={vi.fn()}
          onOpenSwitcher={vi.fn()}
          onRenameChat={vi.fn().mockResolvedValue(undefined)}
          onPinChat={onPinChat}
          onSignOut={vi.fn()}
          onClose={vi.fn()}
          onCollapse={vi.fn()}
          onCreateProject={vi.fn().mockResolvedValue({})}
          onRenameProject={vi.fn().mockResolvedValue(undefined)}
          onUpdateProjectInstructions={vi.fn().mockResolvedValue(undefined)}
          onDeleteProject={vi.fn().mockResolvedValue(undefined)}
          onAssignChatToProject={vi.fn().mockResolvedValue(undefined)}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Pin Trip to Kyoto' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Pin operation failed');
  });
});

describe('ChatSidebar loading states', () => {
  function renderWithStatus(
    status: 'loading' | 'loaded' | 'failed',
    chats: { id: string; title: string }[] = [],
  ) {
    return render(
      <MemoryRouter>
        <ChatSidebar drawerRef={createRef<HTMLElement>()}
          chats={chats}
          status={status}
          open={false}
          collapsed={false}
          onNewChat={vi.fn()}
          onOpenSwitcher={vi.fn()}
          onRenameChat={vi.fn().mockResolvedValue(undefined)}
          onPinChat={vi.fn().mockResolvedValue(undefined)}
          onSignOut={vi.fn()}
          onClose={vi.fn()}
          onCollapse={vi.fn()}
          projects={[]}
          projectsLoading={false}
          onCreateProject={vi.fn().mockResolvedValue({})}
          onRenameProject={vi.fn().mockResolvedValue(undefined)}
          onUpdateProjectInstructions={vi.fn().mockResolvedValue(undefined)}
          onDeleteProject={vi.fn().mockResolvedValue(undefined)}
          onAssignChatToProject={vi.fn().mockResolvedValue(undefined)}
        />
      </MemoryRouter>,
    );
  }

  it('shows a loading status instead of the empty message while loading', () => {
    renderWithStatus('loading');

    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    expect(screen.queryByText('No chats yet')).not.toBeInTheDocument();
  });

  it('shows the chats once loaded', () => {
    renderWithStatus('loaded', [{ id: 'chat-1', title: 'Trip to Kyoto' }]);

    expect(screen.getByRole('link', { name: 'Trip to Kyoto' })).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('says there are no chats only when the loaded list is empty', () => {
    renderWithStatus('loaded');

    expect(screen.getByText('No chats yet')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('removes the placeholders without claiming the list is empty when loading fails', () => {
    renderWithStatus('failed');

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByText('No chats yet')).not.toBeInTheDocument();
  });
});

describe('ChatSidebar projects', () => {
  const project = {
    id: 'project-1',
    data: {
      title: 'Website Redesign',
      instructions: '',
      userId: 'user-1',
      createdAt: '',
      updatedAt: '',
    },
  };

  const projectProps = {
    onOpenSwitcher: vi.fn(),
    projects: [project],
    projectsLoading: false,
    onCreateProject: vi.fn().mockResolvedValue(project),
    onRenameProject: vi.fn().mockResolvedValue(undefined),
    onUpdateProjectInstructions: vi.fn().mockResolvedValue(undefined),
    onDeleteProject: vi.fn().mockResolvedValue(undefined),
    onAssignChatToProject: vi.fn().mockResolvedValue(undefined),
  };

  it('renders assigned chats inside their project instead of general history', () => {
    const chats = [
      {
        id: 'chat-1',
        title: 'Homepage implementation',
        projectId: 'project-1',
        updatedAt: new Date().toISOString(),
      },
      {
        id: 'chat-2',
        title: 'General discussion',
        updatedAt: new Date().toISOString(),
      },
    ];

    render(
      <MemoryRouter>
        <ChatSidebar
          {...projectProps}
          chats={chats}
          open={false}
          collapsed={false}
          onNewChat={vi.fn()}
          onRenameChat={vi.fn().mockResolvedValue(undefined)}
          onPinChat={vi.fn().mockResolvedValue(undefined)}
          onSignOut={vi.fn()}
          onClose={vi.fn()}
          onCollapse={vi.fn()}
        />
      </MemoryRouter>,
    );

    const projectLink = screen.getByRole('link', {
      name: 'Website Redesign',
    });
    const assignedChatLink = screen.getByRole('link', {
      name: 'Homepage implementation',
    });
    const generalChatLink = screen.getByRole('link', {
      name: 'General discussion',
    });

    expect(projectLink).toBeInTheDocument();
    expect(generalChatLink).toBeInTheDocument();

    // The assigned chat must be nested within the project's sidebar section.
    expect(projectLink.closest('section')).toContainElement(assignedChatLink);

    // The assigned chat must appear only once, not in general history.
    expect(screen.getAllByRole('link', { name: 'Homepage implementation' })).toHaveLength(1);
  });

  it('allows an assigned chat to be removed from its project', async () => {
    const user = userEvent.setup();
    const onAssignChatToProject = vi.fn().mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <ChatSidebar
          {...projectProps}
          onAssignChatToProject={onAssignChatToProject}
          chats={[
            {
              id: 'chat-1',
              title: 'Homepage implementation',
              projectId: 'project-1',
              updatedAt: new Date().toISOString(),
            },
          ]}
          open={false}
          collapsed={false}
          onNewChat={vi.fn()}
          onRenameChat={vi.fn().mockResolvedValue(undefined)}
          onPinChat={vi.fn().mockResolvedValue(undefined)}
          onSignOut={vi.fn()}
          onClose={vi.fn()}
          onCollapse={vi.fn()}
        />
      </MemoryRouter>,
    );

    await user.click(
      screen.getByRole('button', {
        name: 'Options for Homepage implementation',
      }),
    );

    await user.click(screen.getByRole('button', { name: 'Remove from project' }));

    expect(onAssignChatToProject).toHaveBeenCalledWith('chat-1', null);
  });

  it('allows an unassigned chat to be assigned to a project', async () => {
    const user = userEvent.setup();
    const onAssignChatToProject = vi.fn().mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <ChatSidebar
          {...projectProps}
          onAssignChatToProject={onAssignChatToProject}
          chats={[
            {
              id: 'chat-1',
              title: 'Homepage implementation',
              updatedAt: new Date().toISOString(),
            },
          ]}
          open={false}
          collapsed={false}
          onNewChat={vi.fn()}
          onRenameChat={vi.fn().mockResolvedValue(undefined)}
          onPinChat={vi.fn().mockResolvedValue(undefined)}
          onSignOut={vi.fn()}
          onClose={vi.fn()}
          onCollapse={vi.fn()}
        />
      </MemoryRouter>,
    );

    await user.click(
      screen.getByRole('button', {
        name: 'Options for Homepage implementation',
      }),
    );

    await user.click(screen.getByRole('button', { name: 'Website Redesign' }));

    expect(onAssignChatToProject).toHaveBeenCalledWith('chat-1', 'project-1');
  });
});

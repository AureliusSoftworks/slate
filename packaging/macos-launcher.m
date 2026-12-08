#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <mach-o/dyld.h>
#include <netinet/in.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>

static pid_t api_pid = -1;
static pid_t web_pid = -1;
static int log_fd = -1;

static const char *kSlatePageURL = "http://127.0.0.1:3847";

static void stop_servers(void) {
  if (api_pid > 0) kill(api_pid, SIGTERM);
  if (web_pid > 0) kill(web_pid, SIGTERM);
  for (int attempt = 0; attempt < 20; attempt++) {
    int status = 0;
    pid_t reaped = waitpid(-1, &status, WNOHANG);
    if (reaped <= 0) break;
  }
}

@interface SlateAppDelegate : NSObject <NSApplicationDelegate, NSWindowDelegate>
@property(nonatomic, strong) NSWindow *window;
@property(nonatomic, copy) NSString *appTitle;
@end

@implementation SlateAppDelegate

- (void)applicationWillTerminate:(NSNotification *)notification {
  (void)notification;
  stop_servers();
  if (log_fd >= 0) {
    close(log_fd);
    log_fd = -1;
  }
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender {
  (void)sender;
  return YES;
}

@end

static void trim(char *text) {
  size_t length = strlen(text);
  while (length > 0 && (text[length - 1] == '\n' || text[length - 1] == '\r' || text[length - 1] == ' ' || text[length - 1] == '\t')) {
    text[--length] = '\0';
  }
}

static int parent_dir(const char *path, char *out, size_t out_len) {
  const char *slash = strrchr(path, '/');
  size_t length;
  if (slash == NULL || slash == path) return -1;
  length = (size_t)(slash - path);
  if (length + 1 > out_len) return -1;
  memcpy(out, path, length);
  out[length] = '\0';
  return 0;
}

static void mkdir_p(const char *path) {
  char buffer[PATH_MAX];
  size_t length = strlen(path);
  char *cursor;
  if (length == 0 || length >= sizeof(buffer)) return;
  memcpy(buffer, path, length + 1);
  for (cursor = buffer + 1; *cursor; cursor++) {
    if (*cursor == '/') {
      *cursor = '\0';
      mkdir(buffer, 0755);
      *cursor = '/';
    }
  }
  mkdir(buffer, 0755);
}

static int read_line_file(const char *path, char *out, size_t out_len) {
  FILE *file = fopen(path, "r");
  if (file == NULL || fgets(out, (int)out_len, file) == NULL) {
    if (file != NULL) fclose(file);
    return -1;
  }
  fclose(file);
  trim(out);
  return 0;
}

static int read_two_lines(const char *path, char *first, size_t first_len, char *second, size_t second_len) {
  FILE *file = fopen(path, "r");
  if (file == NULL) return -1;
  if (fgets(first, (int)first_len, file) == NULL || fgets(second, (int)second_len, file) == NULL) {
    fclose(file);
    return -1;
  }
  fclose(file);
  trim(first);
  trim(second);
  return 0;
}

static int port_open(int port) {
  int fd = socket(AF_INET, SOCK_STREAM, 0);
  struct sockaddr_in address;
  int ok;
  if (fd < 0) return 0;
  memset(&address, 0, sizeof(address));
  address.sin_family = AF_INET;
  address.sin_port = htons((uint16_t)port);
  inet_pton(AF_INET, "127.0.0.1", &address.sin_addr);
  ok = connect(fd, (struct sockaddr *)&address, sizeof(address)) == 0;
  close(fd);
  return ok;
}

static int wait_port(int port) {
  for (int attempt = 0; attempt < 200; attempt++) {
    if (port_open(port)) return 0;
    usleep(100000);
  }
  fprintf(stderr, "Slate did not open its local page.\n");
  return -1;
}

static pid_t start_child(const char *node, const char *cwd, const char *script, int child_log) {
  pid_t pid = fork();
  if (pid != 0) return pid;
  if (chdir(cwd) != 0) _exit(127);
  if (child_log >= 0) {
    dup2(child_log, STDOUT_FILENO);
    dup2(child_log, STDERR_FILENO);
  }
  execl(node, node, script, (char *)NULL);
  _exit(127);
}

static void present_slate_window(NSString *title) {
  @autoreleasepool {
    NSApplication *app = [NSApplication sharedApplication];
    SlateAppDelegate *delegate = [SlateAppDelegate new];
    delegate.appTitle = title;
    [app setDelegate:delegate];
    /* Regular policy puts this process in the Dock and keeps it the front app. */
    [app setActivationPolicy:NSApplicationActivationPolicyRegular];

    NSMenu *menubar = [NSMenu new];
    NSMenuItem *appItem = [NSMenuItem new];
    [menubar addItem:appItem];
    NSMenu *appMenu = [[NSMenu alloc] initWithTitle:title];
    NSMenuItem *quit = [[NSMenuItem alloc] initWithTitle:[NSString stringWithFormat:@"Quit %@", title]
                                                    action:@selector(terminate:)
                                             keyEquivalent:@"q"];
    [appMenu addItem:quit];
    [appItem setSubmenu:appMenu];
    [app setMainMenu:menubar];

    NSRect frame = NSMakeRect(0, 0, 1100, 760);
    NSWindow *window = [[NSWindow alloc] initWithContentRect:frame
                                                    styleMask:(NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable)
                                                      backing:NSBackingStoreBuffered
                                                        defer:NO];
    [window setTitle:title];
    [window setDelegate:delegate];
    [window setReleasedWhenClosed:NO];
    [window center];
    delegate.window = window;

    WKWebView *webView = [[WKWebView alloc] initWithFrame:frame];
    [webView setAutoresizingMask:NSViewWidthSizable | NSViewHeightSizable];
    [window setContentView:webView];
    NSURL *page = [NSURL URLWithString:[NSString stringWithUTF8String:kSlatePageURL]];
    [webView loadRequest:[NSURLRequest requestWithURL:page]];

    [window makeKeyAndOrderFront:nil];
    [app activateIgnoringOtherApps:YES];
    [app run];
  }
}

int main(void) {
  char executable[PATH_MAX];
  char resolved[PATH_MAX];
  char macos_dir[PATH_MAX];
  char contents_dir[PATH_MAX];
  char resources[PATH_MAX];
  char app_root[PATH_MAX];
  char node[PATH_MAX];
  char channel_path[PATH_MAX];
  char entry_path[PATH_MAX];
  char channel[32];
  char web_cwd_rel[PATH_MAX];
  char web_script[PATH_MAX];
  char web_cwd[PATH_MAX];
  char support[PATH_MAX];
  char db_path[PATH_MAX];
  char log_path[PATH_MAX];
  const char *home;
  const char *support_name;
  uint32_t size = sizeof(executable);

  if (_NSGetExecutablePath(executable, &size) != 0 || realpath(executable, resolved) == NULL) return 1;
  if (parent_dir(resolved, macos_dir, sizeof(macos_dir)) != 0) return 1;
  if (parent_dir(macos_dir, contents_dir, sizeof(contents_dir)) != 0) return 1;
  snprintf(resources, sizeof(resources), "%s/Resources", contents_dir);
  snprintf(app_root, sizeof(app_root), "%s/app", resources);
  snprintf(node, sizeof(node), "%s/node/bin/node", resources);
  snprintf(channel_path, sizeof(channel_path), "%s/packaging/installed-channel", app_root);
  snprintf(entry_path, sizeof(entry_path), "%s/packaging/web-entry", app_root);
  if (read_line_file(channel_path, channel, sizeof(channel)) != 0) return 1;
  if (strcmp(channel, "beta") != 0 && strcmp(channel, "main") != 0) return 1;
  if (read_two_lines(entry_path, web_cwd_rel, sizeof(web_cwd_rel), web_script, sizeof(web_script)) != 0) return 1;
  snprintf(web_cwd, sizeof(web_cwd), "%s/%s", app_root, web_cwd_rel);

  home = getenv("HOME");
  if (home == NULL || home[0] == '\0') home = "/tmp";
  support_name = strcmp(channel, "beta") == 0 ? "Slate Beta" : "Slate";
  snprintf(support, sizeof(support), "%s/Library/Application Support/%s", home, support_name);
  mkdir_p(support);
  snprintf(db_path, sizeof(db_path), "%s/slate.sqlite", support);
  snprintf(log_path, sizeof(log_path), "%s/slate.log", support);
  setenv("SLATE_CHANNEL", channel, 1);
  setenv("SLATE_RELEASE", "1", 1);
  setenv("SLATE_DB_PATH", db_path, 1);
  setenv("SLATE_API_PORT", "3848", 1);
  setenv("NEXT_TELEMETRY_DISABLED", "1", 1);
  /* The traced web server reads these. The API keeps its own port. */
  setenv("HOSTNAME", "127.0.0.1", 1);
  setenv("PORT", "3847", 1);

  /* Start the servers before AppKit. Forking after the GUI is unsafe. */
  log_fd = open(log_path, O_CREAT | O_WRONLY | O_APPEND, 0644);
  api_pid = start_child(node, app_root, "apps/api/dist/server.js", log_fd);
  web_pid = start_child(node, web_cwd, web_script, log_fd);
  if (api_pid < 0 || web_pid < 0) return 1;
  if (wait_port(3848) != 0 || wait_port(3847) != 0) {
    stop_servers();
    return 1;
  }

  present_slate_window([NSString stringWithUTF8String:support_name]);
  stop_servers();
  if (log_fd >= 0) close(log_fd);
  return 0;
}

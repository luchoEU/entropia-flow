using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

// The account page has no Neutralino API. Cookies travel only over the
// redirected pipe to the worker that launched this process.
internal sealed class AccountLoginForm : Form
{
    private const string Origin = "https://account.entropiauniverse.com";
    private readonly WebView2 web = new WebView2();
    private readonly Label status = new Label();
    private readonly Button retry = new Button();
    private readonly System.Windows.Forms.Timer parentCheck = new System.Windows.Forms.Timer();
    private readonly int parentPid;
    private readonly string profilePath;
    private bool checking;

    internal AccountLoginForm(int parentPid, string profilePath)
    {
        this.parentPid = parentPid;
        this.profilePath = profilePath;
        Text = "Entropia Universe Sign In";
        Width = 900;
        Height = 720;
        StartPosition = FormStartPosition.CenterScreen;
        status.Dock = DockStyle.Bottom;
        status.Height = 28;
        status.Text = "Sign in to your Entropia Universe account.";
        retry.Dock = DockStyle.Bottom;
        retry.Height = 30;
        retry.Text = "Retry account verification";
        retry.Click += delegate { if (!checking && web.CoreWebView2 != null) web.Source = new Uri(Origin + "/account/inventory"); };
        web.Dock = DockStyle.Fill;
        Controls.Add(web);
        Controls.Add(retry);
        Controls.Add(status);
        Shown += InitializeWebView;
        FormClosing += OnClosing;
        parentCheck.Interval = 1000;
        parentCheck.Tick += CheckParent;
        parentCheck.Start();
    }

    private async void InitializeWebView(object sender, EventArgs args)
    {
        try
        {
            var environment = await CoreWebView2Environment.CreateAsync(null, profilePath);
            await web.EnsureCoreWebView2Async(environment);
            web.CoreWebView2.Settings.AreDevToolsEnabled = false;
            web.CoreWebView2.Settings.IsWebMessageEnabled = false;
            web.CoreWebView2.NavigationStarting += delegate(object source, CoreWebView2NavigationStartingEventArgs navigation) {
                Uri destination;
                if (!Uri.TryCreate(navigation.Uri, UriKind.Absolute, out destination) || destination.Scheme != Uri.UriSchemeHttps)
                    navigation.Cancel = true;
            };
            web.CoreWebView2.NavigationCompleted += NavigationCompleted;
            web.Source = new Uri(Origin + "/account/inventory");
        }
        catch
        {
            status.Text = "Unable to open sign-in. Check the WebView2 Runtime and try again.";
        }
    }

    private async void NavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs args)
    {
        if (checking || !args.IsSuccess || web.Source == null) return;
        Uri current = web.Source;
        if (current.Scheme != Uri.UriSchemeHttps ||
            !String.Equals(current.Host, "account.entropiauniverse.com", StringComparison.OrdinalIgnoreCase) ||
            current.AbsolutePath.TrimEnd('/') != "/account/inventory") return;

        checking = true;
        status.Text = "Checking account session...";
        try
        {
            var cookies = new Dictionary<string, object>();
            foreach (string path in new[] { "/account/inventory", "/api/account/myitems", "/api/account/getaccountbalance" })
            {
                var matches = await web.CoreWebView2.CookieManager.GetCookiesAsync(Origin + path);
                foreach (var cookie in matches)
                {
                    string key = cookie.Name + "\n" + cookie.Domain + "\n" + cookie.Path;
                    cookies[key] = new Dictionary<string, object> {
                        { "Name", cookie.Name }, { "Value", cookie.Value },
                        { "Domain", cookie.Domain }, { "Path", cookie.Path },
                        { "Secure", cookie.IsSecure }, { "HttpOnly", cookie.IsHttpOnly }
                    };
                }
            }
            if (cookies.Count == 0)
            {
                status.Text = "Sign in to continue.";
                return;
            }
            string message = new JavaScriptSerializer().Serialize(cookies.Values);
            Console.Out.WriteLine(message);
            Console.Out.Flush();
            string result = await Console.In.ReadLineAsync();
            if (result == "ok")
            {
                Close();
                return;
            }
            status.Text = "Account could not be verified. Sign in and try again.";
        }
        catch
        {
            status.Text = "Account could not be verified. Sign in and try again.";
        }
        finally { checking = false; }
    }

    private void CheckParent(object sender, EventArgs args)
    {
        try { using (Process parent = Process.GetProcessById(parentPid)) { if (parent.HasExited) Close(); } }
        catch { Close(); }
    }

    private void OnClosing(object sender, FormClosingEventArgs args)
    {
        parentCheck.Stop();
        try { if (web.CoreWebView2 != null) web.CoreWebView2.CookieManager.DeleteAllCookies(); }
        catch { }
        web.Dispose();
    }

    [STAThread]
    private static int Main(string[] args)
    {
        int parentPid;
        if (args.Length != 1 || !Int32.TryParse(args[0], out parentPid)) return 1;
        string profile = Path.Combine(Path.GetTempPath(), "EntropiaFlowLogin-" + Guid.NewGuid().ToString("N"));
        try
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new AccountLoginForm(parentPid, profile));
            return 0;
        }
        finally
        {
            for (int i = 0; i < 8; i++)
            {
                try { if (Directory.Exists(profile)) Directory.Delete(profile, true); break; }
                catch { Thread.Sleep(250); }
            }
        }
    }
}

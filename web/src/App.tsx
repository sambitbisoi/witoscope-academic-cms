import { DecisionsScreen } from './Decisions';
import { HeldOutScreen } from './HeldOut';
import { MicroConceptsScreen } from './MicroConcepts';
import { DiscoveryScreen } from './Discovery';
import { MappingScreen } from './Mapping';
import { ClassLevelsScreen } from './ClassLevels';
import type { Session } from '@supabase/supabase-js';
import { useEffect, useState, type FormEvent } from 'react';
import { Home as HomeScreen } from './Home';
import { ImportDetail, ImportsList } from './Imports';
import { parseRoute } from './logic';
import { OpenQuestion, Shell, useHash } from './Shell';
import { Workspace } from './Workspace';
import { ReviewQueue } from './ReviewQueue';
import { PassagePage, PassagesView } from './Passages';
import { GenerateScreen, RunScreen } from './Generate';
import { ModelCheckScreen } from './ModelCheck';
import { ProposedList } from './Proposed';
import { ConceptScreen } from './English';
import { CurriculumMap } from './Curriculum';
import { CourseEditor, CoursesScreen } from './Courses';
import { CloneScreen, CompareScreen, UploadScreen } from './CourseTools';
import { configError, isAdmin, supabase } from './supabase';
import { setPrefUser } from './viewPrefs';
import { ReviewScreen } from './ReviewScreen';
import { DisplayMappingScreen } from './DisplayMapping';

type Access = 'checking' | 'admin' | 'denied' | 'error';

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [access, setAccess] = useState<Access>('checking');

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    setPrefUser(session?.user.id); // clean reading view: Read / Edit, Expand and pins are remembered per user
    if (!session) return;
    setAccess('checking');
    isAdmin(session.user.id).then((ok) => setAccess(ok ? 'admin' : 'denied')).catch(() => setAccess('error'));
  }, [session?.user.id]);

  if (configError) return <Centered><h1>WitoScope CMS</h1><p className="error">{configError}</p></Centered>;
  if (session === undefined) return <Centered><p className="muted">Loading…</p></Centered>;
  if (!session) return <SignIn />;
  if (access === 'checking') return <Centered><p className="muted">Checking access…</p></Centered>;
  if (access === 'denied') return <NotAuthorised email={session.user.email} />;
  if (access === 'error') return <Centered><h1>WitoScope CMS</h1><p className="error">Couldn't check your access. Try again in a moment.</p><SignOut /></Centered>;
  return <Home email={session.user.email} />;
}

function SignIn() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) setError(error.message === 'Invalid login credentials' ? 'Email or password is wrong.' : error.message);
  }

  return (
    <Centered>
      <h1>WitoScope CMS</h1>
      <p className="muted">Question bank · internal</p>
      <form onSubmit={submit}>
        <label>Email<input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
        <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </Centered>
  );
}

function NotAuthorised({ email }: { email?: string }) {
  return (
    <Centered>
      <h1>WitoScope CMS</h1>
      <p><strong>{email}</strong> can't use the CMS.</p>
      <p className="muted">Only the CMS admin account has access.</p>
      <SignOut />
    </Centered>
  );
}

function Home({ email }: { email?: string }) {
  const route = parseRoute(useHash());
  return (
    <Shell email={email} route={route}>
      {route.name === 'home' ? <HomeScreen grade={route.grade} />
        : route.name === 'browse' ? <Workspace subject={route.subject} cls={route.cls} strand={route.strand} ch={route.ch} topic={route.topic} q={route.q} v={route.v} tab={route.tab} edit={route.edit} row={route.row} chview={route.chview} item={route.item} />
        : route.name === 'question' ? <OpenQuestion id={route.id} />
        : route.name === 'concept' ? <ConceptScreen key={route.id} id={route.id} />
        : route.name === 'review' ? <main className="wide"><ReviewQueue key={route.run ?? ''} initial={route.show} run={route.run} /></main>
        : route.name === 'passages' ? <main className="wide"><PassagesView f={route.f} i={route.i} /></main>
        : route.name === 'passage' ? <main className="wide"><PassagePage key={route.id} id={route.id} /></main>
        : route.name === 'map' ? <main className="wide"><CurriculumMap {...route} /></main>
        : route.name === 'proposed' ? <main className="wide proposed-main"><ProposedList kind={route.kind} item={route.item} /></main>
        : route.name === 'generate' ? <GenerateScreen questionId={route.q} setId={route.set} topicId={route.topic} />
        : route.name === 'run' ? <RunScreen runId={route.id} />
        : route.name === 'model-check' ? <ModelCheckScreen runId={route.id} />
        : route.name === 'decisions' ? <main className="wide"><DecisionsScreen /></main>
        : route.name === 'courses' ? <CoursesScreen />
        : route.name === 'course' ? <CourseEditor id={route.id} step={route.step} ch={route.ch} />
        : route.name === 'course-upload' ? <UploadScreen replace={route.replace} />
        : route.name === 'course-clone' ? <CloneScreen id={route.id} />
        : route.name === 'course-compare' ? <CompareScreen a={route.a} b={route.b} />
        : route.name === 'held' ? <main className="wide"><HeldOutScreen id={route.id} status={route.status} /></main>
        : route.name === 'micro' ? <main className="wide"><MicroConceptsScreen sel={route.sel} /></main>
        : route.name === 'discovery' ? <main className="wide"><DiscoveryScreen route={route} /></main>
        : route.name === 'mapping' ? <main className="wide mapping-main"><MappingScreen route={route} /></main>
        : route.name === 'levels' ? <main className="wide"><ClassLevelsScreen route={route} /></main>
        : route.name === 'review-items' ? <ReviewScreen route={route} />
        : route.name === 'display-mapping' ? <main className="wide"><DisplayMappingScreen subject={route.s} /></main>
        : route.name === 'imports' ? <main><ImportsList /></main>
        : route.name === 'import' ? <main><ImportDetail id={route.id} /></main>
        : <main><p>Page not found. <a href="#/">Home</a></p></main>}
    </Shell>
  );
}

function SignOut({ small }: { small?: boolean }) {
  return <button className={small ? 'link' : 'secondary'} onClick={() => supabase.auth.signOut()}>Sign out</button>;
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="centered"><div className="card">{children}</div></div>;
}

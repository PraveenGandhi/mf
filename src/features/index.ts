/**
 * Every page entry imports all features: navigation swaps `#main` via Unpoly
 * without loading another page's script, so each feature's compiler must
 * already be registered for the swapped-in markup.
 */
import './dashboard';
import './filters';
import './transactions';
import './manage';
import './stats';
import './simulation';
import './stepup';

---- MODULE IterationLifecycle ----
EXTENDS FiniteSets, Naturals
VARIABLE status

Ids == {"manual", "automatic"}
Terminal == {"completed", "canceled"}
Open == {"planned", "active"}
Init == status = [i \in Ids |-> "planned"]

Start(i) ==
  /\ status[i] = "planned"
  /\ \A j \in Ids : status[j] # "active"
  /\ status' = [status EXCEPT ![i] = "active"]

Cancel(i) ==
  /\ status[i] \in Open
  /\ status' = [status EXCEPT ![i] = "canceled"]

Complete(i) ==
  /\ status[i] = "active"
  /\ status' = [status EXCEPT ![i] = "completed"]

\* Maintenance may catch up after an entire scheduled window was missed.
Expire ==
  /\ status["automatic"] \in Open
  /\ status' = [status EXCEPT !["automatic"] = "completed"]

Next == (\E i \in Ids : Start(i) \/ Cancel(i) \/ Complete(i)) \/ Expire
Spec == Init /\ [][Next]_status

TypeOK == status \in [Ids -> (Open \cup Terminal)]
SingleActive == Cardinality({i \in Ids : status[i] = "active"}) <= 1
TerminalIsFinal == [][\A i \in Ids : status[i] \in Terminal => status'[i] = status[i]]_status
====

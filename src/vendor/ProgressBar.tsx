// Adapted from wingkwong/react-quiz-component, MIT, Copyright (c) 2018 Wing Kam Wong.
import type {CSSProperties} from 'react';
export default function ProgressBar({progress}:{progress:number}){const percentage=Math.min(100,Math.max(0,progress));return <div className="quiz-progress-wrapper"><progress className="quiz-progress" aria-label={`作答进度 ${Math.round(percentage)}%`} max={100} value={percentage} style={{height:'6px','--quiz-progress-color':'var(--accent)'} as CSSProperties}/><span>{Math.round(percentage)}%</span></div>;}
